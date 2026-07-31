import type { FastifyInstance, FastifyPluginOptions } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import type { Hub } from '../broadcast/hub.js'
import type { RoomStore } from '../domain/room-store.js'

interface Deps extends FastifyPluginOptions {
  store: RoomStore
  hub: Hub
}

interface VoteBody {
  optionIndex: number
  voterId: string
}

/**
 * Teto de votos por minuto por endereço de origem.
 *
 * O número é alto de propósito. Uma turma inteira sai por um único endereço: o
 * WiFi do campus faz NAT de todos os celulares em um IP só, e quem está no 4G
 * cai nos pools de CGNAT da operadora, que também concentram muita gente no
 * mesmo endereço. Uma sala com algumas dezenas de celulares, cada pessoa
 * trocando o voto um punhado de vezes na mesma pergunta, e várias perguntas
 * por hora, já passa de trezentas requisições no minuto seguinte à abertura de
 * uma rodada. Mil e quinhentos é o pico realista de um auditório cheio; dois
 * mil deixa folga em cima disso.
 *
 * O limite existe só contra exaustão de recurso, não contra enchimento de urna.
 * Encher urna já é impossível: o domínio deduplica por voterId, então voto
 * repetido substitui o anterior em vez de somar. Por isso a chave continua
 * sendo o IP, e não o voterId: o limitador roda em onRequest, antes do corpo
 * ser lido, onde o voterId ainda não existe.
 *
 * Não reduzir este valor sem refazer a conta acima.
 */
export const MAX_VOTOS_POR_MINUTO = 2000

export async function votesRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { store, hub } = deps

  await app.register(rateLimit, {
    max: MAX_VOTOS_POR_MINUTO,
    timeWindow: '1 minute',
    keyGenerator: (request) => request.ip,
  })

  app.post<{ Params: { code: string }; Body: VoteBody }>(
    '/rooms/:code/votes',
    async (request, reply) => {
      const corpo = request.body ?? ({} as VoteBody)
      const round = store.vote(request.params.code, {
        optionIndex: corpo.optionIndex,
        voterId: corpo.voterId ?? '',
      })
      hub.publishTally(request.params.code, round.id, round.voters.size)
      return reply.code(202).send({ ok: true, optionIndex: corpo.optionIndex })
    },
  )
}
