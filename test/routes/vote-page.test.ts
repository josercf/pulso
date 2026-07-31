import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'

const config = loadConfig({
  ADMIN_KEY: 'chave-secreta',
  PUBLIC_BASE_URL: 'https://vote.jrcf.dev',
  LOG_LEVEL: 'silent',
})

describe('página de voto', () => {
  let app: FastifyInstance
  let code: string

  beforeEach(async () => {
    app = buildApp({ config })
    await app.ready()
    const sala = await app.inject({
      method: 'POST',
      url: '/rooms',
      headers: { 'x-admin-key': 'chave-secreta' },
      payload: {},
    })
    code = sala.json().code
  })

  afterEach(async () => {
    await app.close()
  })

  it('serve a página html da sala', async () => {
    const resposta = await app.inject({ method: 'GET', url: `/v/${code}` })
    expect(resposta.statusCode).toBe(200)
    expect(resposta.headers['content-type']).toContain('text/html')
    expect(resposta.body).toContain(`"${code}"`)
    expect(resposta.body).toContain('Aguardando a próxima pergunta')
  })

  it('a página não expõe o token de host', async () => {
    const sala = app.store.getRoom(code)
    const resposta = await app.inject({ method: 'GET', url: `/v/${code}` })
    expect(resposta.body).not.toContain(sala.hostToken)
  })

  it('a página define a content-security-policy da rota', async () => {
    const resposta = await app.inject({ method: 'GET', url: `/v/${code}` })
    expect(resposta.headers['content-security-policy']).toBe(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
    )
  })

  it('responde 404 para sala inexistente', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/v/ZZZZZZ' })
    expect(resposta.statusCode).toBe(404)
    expect(resposta.json().error).toBe('sala_inexistente')
  })

  it('serve o qr code em svg', async () => {
    const resposta = await app.inject({ method: 'GET', url: `/v/${code}/qr.svg` })
    expect(resposta.statusCode).toBe(200)
    expect(resposta.headers['content-type']).toContain('image/svg+xml')
    expect(resposta.body).toContain('<svg')
  })

  it('responde 404 no qr de sala inexistente', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/v/ZZZZZZ/qr.svg' })
    expect(resposta.statusCode).toBe(404)
    expect(resposta.json().error).toBe('sala_inexistente')
  })
})
