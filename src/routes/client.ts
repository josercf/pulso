import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'

const aqui = dirname(fileURLToPath(import.meta.url))
const CLIENTE = readFileSync(join(aqui, '..', 'client', 'client.js'), 'utf8')

export async function clientRoutes(app: FastifyInstance): Promise<void> {
  app.get('/client.js', async (_request, reply) =>
    reply
      .header('content-type', 'application/javascript; charset=utf-8')
      .header('cache-control', 'public, max-age=300')
      .header('access-control-allow-origin', '*')
      .send(CLIENTE),
  )
}
