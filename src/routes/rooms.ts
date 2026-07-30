import type { FastifyInstance, FastifyPluginOptions } from 'fastify'
import type { Config } from '../config.js'
import type { RoomStore } from '../domain/room-store.js'

interface Deps extends FastifyPluginOptions {
  store: RoomStore
  config: Config
}

interface CreateRoomBody {
  label?: string
  ttlHours?: number
}

export async function roomsRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { store, config } = deps

  app.post<{ Body: CreateRoomBody }>('/rooms', async (request, reply) => {
    const chave = request.headers['x-admin-key']
    if (chave !== config.adminKey) {
      return reply
        .code(401)
        .send({ error: 'nao_autorizado', message: 'Chave de admin ausente ou incorreta.' })
    }

    const corpo = request.body ?? {}
    const sala = store.createRoom({
      label: corpo.label ?? null,
      ttlHours: corpo.ttlHours ?? config.roomTtlHours,
    })

    return reply.code(201).send({
      code: sala.code,
      hostToken: sala.hostToken,
      voteUrl: `${config.publicBaseUrl}/v/${sala.code}`,
      deckParam: `${sala.code}.${sala.hostToken}`,
      expiresAt: sala.expiresAt.toISOString(),
    })
  })
}
