import type { FastifyInstance, FastifyPluginOptions } from 'fastify'
import type { Hub } from '../broadcast/hub.js'
import type { RoomStore } from '../domain/room-store.js'
import { toPublicRound } from '../domain/room.js'

interface Deps extends FastifyPluginOptions {
  store: RoomStore
  hub: Hub
}

interface OpenRoundBody {
  questionKey: string
  optionCount: number
}

export async function roundsRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { store, hub } = deps

  app.post<{ Params: { code: string }; Body: OpenRoundBody }>(
    '/rooms/:code/rounds',
    async (request, reply) => {
      const { code } = request.params
      const token = request.headers['x-host-token']

      // A rodada que esta abertura encerra é identificada antes da chamada:
      // é a que está aberta agora, comparada por identidade com a que sai de
      // openRound. Deduzir isso depois por closedAt seria uma heurística de
      // relógio, que o plano proíbe.
      const salaAntes = store.getRoom(code)
      const chaveAberta = salaAntes.openRoundKey
      const abertaAntes = chaveAberta ? salaAntes.rounds.get(chaveAberta) : undefined

      const { round, created } = store.openRound(
        code,
        typeof token === 'string' ? token : undefined,
        {
          questionKey: request.body?.questionKey ?? '',
          optionCount: request.body?.optionCount ?? 0,
        },
      )

      if (abertaAntes && abertaAntes.id !== round.id && abertaAntes.status === 'encerrada') {
        hub.publish(code, 'rodada-encerrada', { roundId: abertaAntes.id })
      }
      hub.publish(code, 'rodada-aberta', toPublicRound(round))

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
    const { room } = store.findRound(request.params.id)
    hub.publish(room.code, 'rodada-revelada', toPublicRound(round))
    return reply.code(200).send(toPublicRound(round))
  })
}
