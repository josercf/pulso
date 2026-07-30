import type { OutgoingHttpHeaders } from 'node:http'
import type { FastifyInstance, FastifyPluginOptions } from 'fastify'
import type { Hub, HubEvent } from '../broadcast/hub.js'
import type { RoomStore } from '../domain/room-store.js'
import { toPublicRound } from '../domain/room.js'

interface Deps extends FastifyPluginOptions {
  store: RoomStore
  hub: Hub
}

const INTERVALO_PING_MS = 20_000
const MAX_ASSINANTES_POR_SALA = 200

export async function streamRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { store, hub } = deps

  app.get<{ Params: { code: string } }>(
    '/rooms/:code/stream',
    async (request, reply) => {
      const { code } = request.params
      const sala = store.getRoom(code)

      if (hub.subscriberCount(code) >= MAX_ASSINANTES_POR_SALA) {
        return reply.code(503).send({
          error: 'sala_lotada',
          message: 'Limite de conexões simultâneas atingido nesta sala.',
        })
      }

      // reply.raw.writeHead sobrescreve tudo: se não juntarmos o que o
      // Fastify já acumulou via reply.header (o Access-Control-Allow-Origin
      // do @fastify/cors, os cabeçalhos do helmet), essas respostas somem e
      // o EventSource do deck, que vive em outra origem, é bloqueado pelo
      // navegador sem erro nenhum do lado do servidor.
      //
      // O merge é feito por atribuição indexada, e não por spread direto de
      // reply.getHeaders(): o tipo que o Fastify declara para esse método
      // marca toda propriedade conhecida (accept, authorization etc.) como
      // number|string|string[], mais largo do que o tipo específico que o
      // Node exige para essas mesmas chaves em OutgoingHttpHeaders. Um
      // spread literal herda essas propriedades nomeadas e quebra a checagem;
      // a atribuição via chave computada passa pela assinatura de índice.
      const cabecalhosSse: OutgoingHttpHeaders = {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      }
      for (const [chave, valor] of Object.entries(reply.getHeaders())) {
        if (valor !== undefined && !(chave in cabecalhosSse)) cabecalhosSse[chave] = valor
      }
      reply.raw.writeHead(200, cabecalhosSse)

      const escrever = (evento: HubEvent) => {
        reply.raw.write(`event: ${evento.event}\n`)
        reply.raw.write(`data: ${JSON.stringify(evento.data)}\n\n`)
      }

      const rodadaAtual = sala.openRoundKey
        ? sala.rounds.get(sala.openRoundKey)
        : undefined

      escrever({
        event: 'sala',
        data: {
          code: sala.code,
          label: sala.label,
          round: rodadaAtual ? toPublicRound(rodadaAtual) : null,
        },
      })

      const cancelar = hub.subscribe(code, escrever)
      const ping = setInterval(() => reply.raw.write(': ping\n\n'), INTERVALO_PING_MS)
      ping.unref?.()

      const encerrar = () => {
        clearInterval(ping)
        cancelar()
      }
      request.raw.on('close', encerrar)
      reply.raw.on('error', encerrar)

      return reply
    },
  )
}
