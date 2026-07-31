import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'

const config = loadConfig({
  ADMIN_KEY: 'chave-secreta',
  PUBLIC_BASE_URL: 'https://vote.jrcf.dev',
  LOG_LEVEL: 'silent',
})

describe('rota do cliente do deck', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    app = buildApp({ config })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  it('serve o script do cliente com 200', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/client.js' })
    expect(resposta.statusCode).toBe(200)
  })

  it('serve com content-type de javascript', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/client.js' })
    expect(resposta.headers['content-type']).toContain('application/javascript')
  })

  it('libera cors para a origem do deck, que vive em outro domínio', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/client.js' })
    expect(resposta.headers['access-control-allow-origin']).toBe('*')
  })

  it('o corpo contém o ponto de entrada da fábrica do cliente', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/client.js' })
    expect(resposta.body).toContain('global.PulsoClient = { create: createPulsoClient }')
  })
})
