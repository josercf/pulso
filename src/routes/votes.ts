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

export async function votesRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { store, hub } = deps

  await app.register(rateLimit, {
    max: 30,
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
