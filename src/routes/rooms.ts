import type { FastifyInstance, FastifyPluginOptions } from 'fastify'
import { TTL_HORAS_MAX, TTL_HORAS_MIN, type Config } from '../config.js'
import { erros } from '../domain/errors.js'
import type { RoomStore } from '../domain/room-store.js'

interface Deps extends FastifyPluginOptions {
  store: RoomStore
  config: Config
}

interface CreateRoomBody {
  label?: string
  ttlHours?: number
}

function ttlValido(valor: unknown): valor is number {
  return (
    typeof valor === 'number' &&
    Number.isInteger(valor) &&
    valor >= TTL_HORAS_MIN &&
    valor <= TTL_HORAS_MAX
  )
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

    // O ttlHours do corpo é a mesma grandeza validada em ROOM_TTL_HOURS, mas
    // chega pela rede sem passar por aquele validador. Sem esta checagem, um
    // valor não numérico cria uma sala com expiresAt inválido, que o sweep()
    // nunca consegue remover; zero ou negativo cria uma sala já vencida no
    // instante em que nasce; e um valor enorme cria uma sala que sobrevive ao
    // container. Ausente segue valendo o padrão da configuração.
    const ttlBruto: unknown = corpo.ttlHours
    if (ttlBruto !== undefined && ttlBruto !== null && !ttlValido(ttlBruto)) {
      throw erros.ttlHoursInvalido(TTL_HORAS_MIN, TTL_HORAS_MAX)
    }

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
