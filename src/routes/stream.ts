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

      reply.raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })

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
