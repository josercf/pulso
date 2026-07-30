import { loadConfig } from './config.js'
import { buildApp } from './server.js'

const config = loadConfig(process.env)
const app = buildApp({ config })

try {
  await app.listen({ port: config.port, host: '0.0.0.0' })
} catch (erro) {
  app.log.error({ erro }, 'falha ao iniciar o serviço')
  process.exit(1)
}

for (const sinal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sinal, () => {
    void app.close().then(() => process.exit(0))
  })
}
