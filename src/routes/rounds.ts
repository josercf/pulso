import type { FastifyInstance, FastifyPluginOptions } from 'fastify'
import type { RoomStore } from '../domain/room-store.js'
import { toPublicRound } from '../domain/room.js'

interface Deps extends FastifyPluginOptions {
  store: RoomStore
}

interface OpenRoundBody {
  questionKey: string
  optionCount: number
}

export async function roundsRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { store } = deps

  app.post<{ Params: { code: string }; Body: OpenRoundBody }>(
    '/rooms/:code/rounds',
    async (request, reply) => {
      const token = request.headers['x-host-token']
      const { round, created } = store.openRound(
        request.params.code,
        typeof token === 'string' ? token : undefined,
        {
          questionKey: request.body?.questionKey ?? '',
          optionCount: request.body?.optionCount ?? 0,
        },
      )

      return reply.code(created ? 201 : 200).send({
        ...toPublicRound(round),
        openedAt: round.openedAt.toISOString(),
      })
    },
  )

  app.post<{ Params: { id: string } }>('/rounds/:id/reveal', async (request, reply) => {
    const token = request.headers['x-host-token']
    const round = store.reveal(
      request.params.id,
      typeof token === 'string' ? token : undefined,
    )
    return reply.code(200).send(toPublicRound(round))
  })
}
