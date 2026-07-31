import Fastify, { type FastifyError, type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import { Hub } from './broadcast/hub.js'
import type { Config } from './config.js'
import { DomainError } from './domain/errors.js'
import { RoomStore } from './domain/room-store.js'
import { type Archive, nullArchive } from './persistence/archive.js'
import { clientRoutes } from './routes/client.js'
import { roomsRoutes } from './routes/rooms.js'
import { roundsRoutes } from './routes/rounds.js'
import { streamRoutes } from './routes/stream.js'
import { votePageRoutes } from './routes/vote-page.js'
import { votesRoutes } from './routes/votes.js'

export interface AppDeps {
  config: Config
  store?: RoomStore
  archive?: Archive
  hub?: Hub
}

declare module 'fastify' {
  interface FastifyInstance {
    store: RoomStore
  }
}

const INTERVALO_SWEEP_MS = 5 * 60 * 1000

/**
 * Quantidade de proxies reversos na frente do serviço. Em produção é exatamente
 * um, o nginx-proxy-manager do home01. Confiar em todos (trustProxy: true) faz o
 * Fastify aceitar a entrada mais à esquerda de X-Forwarded-For, que qualquer
 * cliente pode forjar, e com isso o limite de votos por IP vira decoração: quem
 * abusa ganha um balde novo a cada requisição enquanto a turma inteira, que sai
 * legitimamente por um IP só, divide um balde. Com a contagem de saltos vale o
 * endereço que o nosso proxy acrescenta, e só ele.
 */
const SALTOS_DE_PROXY = 1

export function buildApp(deps: AppDeps): FastifyInstance {
  const { config } = deps
  const archive = deps.archive ?? nullArchive

  const app = Fastify({
    logger: { level: config.logLevel },
    bodyLimit: 4096,
    trustProxy: SALTOS_DE_PROXY,
  })

  const store =
    deps.store ??
    new RoomStore({
      defaultTtlHours: config.roomTtlHours,
      archive,
      onArchiveError: (erro) =>
        app.log.error({ erro }, 'falha ao arquivar rodada, apuração entregue mesmo assim'),
    })

  const hub = deps.hub ?? new Hub()

  app.decorate('store', store)

  // crossOriginResourcePolicy precisa ser cross-origin: o deck vive em outra
  // origem e carrega /client.js e o QR como <img>. O padrão same-origin do
  // helmet bloquearia os dois no navegador, sem erro visível no servidor.
  app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
  app.register(cors, {
    origin: config.allowedOrigins.length > 0 ? config.allowedOrigins : false,
    methods: ['GET', 'POST'],
    allowedHeaders: ['content-type', 'x-admin-key', 'x-host-token'],
  })

  app.register(roomsRoutes, { store, config })
  app.register(roundsRoutes, { store, hub })
  app.register(votesRoutes, { store, hub })
  app.register(streamRoutes, { store, hub })
  app.register(votePageRoutes, { store, config })
  app.register(clientRoutes)

  // O arquivamento é reportado a partir do Archive que de fato foi construído,
  // nunca a partir da configuração. Quando o banco está fora, o index.ts cai
  // para o nullArchive, e é isso que o operador precisa enxergar aqui: dizer
  // "postgres" só porque DATABASE_URL existe esconderia justamente a falha.
  app.get('/health', async () => ({
    ok: true,
    rooms: store.size(),
    archive: archive === nullArchive ? 'off' : 'postgres',
    uptime: Math.round(process.uptime()),
  }))

  app.setErrorHandler((erro: FastifyError | DomainError, _request, reply) => {
    if (erro instanceof DomainError) {
      return reply.code(erro.status).send({ error: erro.code, message: erro.message })
    }
    if (erro.statusCode === 429) {
      return reply
        .code(429)
        .send({ error: 'muitas_requisicoes', message: 'Aguarde um instante e tente de novo.' })
    }
    if (erro.statusCode && erro.statusCode < 500) {
      return reply
        .code(erro.statusCode)
        .send({ error: 'requisicao_invalida', message: erro.message })
    }
    app.log.error({ erro }, 'erro não tratado')
    return reply
      .code(500)
      .send({ error: 'erro_interno', message: 'Erro interno do serviço.' })
  })

  const relogioSweep = setInterval(() => {
    const removidas = store.sweep()
    if (removidas > 0) app.log.info({ removidas }, 'salas expiradas removidas')
  }, INTERVALO_SWEEP_MS)
  relogioSweep.unref()
  app.addHook('onClose', async () => {
    clearInterval(relogioSweep)
    hub.close()
  })

  return app
}
