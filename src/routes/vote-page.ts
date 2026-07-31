import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance, FastifyPluginOptions } from 'fastify'
import QRCode from 'qrcode'
import type { Config } from '../config.js'
import type { RoomStore } from '../domain/room-store.js'

interface Deps extends FastifyPluginOptions {
  store: RoomStore
  config: Config
}

const aqui = dirname(fileURLToPath(import.meta.url))
const TEMPLATE = readFileSync(join(aqui, '..', 'client', 'vote-page.html'), 'utf8')

export async function votePageRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { store, config } = deps

  app.get<{ Params: { code: string } }>('/v/:code', async (request, reply) => {
    const sala = store.getRoom(request.params.code)
    return reply
      .header('content-type', 'text/html; charset=utf-8')
      .header('cache-control', 'no-store')
      // A página usa style e script inline de propósito, para não depender de
      // nenhum arquivo externo. A CSP fecha tudo que ela não precisa.
      .header(
        'content-security-policy',
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
      )
      .send(TEMPLATE.replaceAll('__ROOM_CODE__', sala.code))
  })

  app.get<{ Params: { code: string } }>('/v/:code/qr.svg', async (request, reply) => {
    const sala = store.getRoom(request.params.code)
    const svg = await QRCode.toString(`${config.publicBaseUrl}/v/${sala.code}`, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
    })
    return reply
      .header('content-type', 'image/svg+xml; charset=utf-8')
      .header('cache-control', 'public, max-age=86400')
      .send(svg)
  })
}
