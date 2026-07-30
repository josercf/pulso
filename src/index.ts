import { loadConfig } from './config.js'
import { type Archive, nullArchive } from './persistence/archive.js'
import { createPostgresArchive } from './persistence/postgres-archive.js'
import { buildApp } from './server.js'

const config = loadConfig(process.env)

let archive: Archive = nullArchive
if (config.databaseUrl) {
  try {
    archive = await createPostgresArchive(config.databaseUrl)
  } catch (erro) {
    // Banco fora nunca impede o serviço de subir. Só o histórico se perde.
    console.error('falha ao preparar o arquivamento, seguindo sem banco', erro)
  }
}

const app = buildApp({ config, archive })

try {
  await app.listen({ port: config.port, host: '0.0.0.0' })
} catch (erro) {
  app.log.error({ erro }, 'falha ao iniciar o serviço')
  process.exit(1)
}

for (const sinal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sinal, () => {
    void app
      .close()
      .then(() => archive.close?.())
      .then(() => process.exit(0))
  })
}
