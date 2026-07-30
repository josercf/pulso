import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../../src/server.js'
import { loadConfig } from '../../src/config.js'

const config = loadConfig({
  ADMIN_KEY: 'chave-secreta',
  PUBLIC_BASE_URL: 'https://vote.jrcf.dev',
})

describe('POST /rooms', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    app = buildApp({ config })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  it('cria sala com chave de admin correta', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: '/rooms',
      headers: { 'x-admin-key': 'chave-secreta' },
      payload: { label: 'MWE 3SI' },
    })

    expect(resposta.statusCode).toBe(201)
    const corpo = resposta.json()
    expect(corpo.code).toHaveLength(6)
    expect(corpo.hostToken).toHaveLength(32)
    expect(corpo.voteUrl).toBe(`https://vote.jrcf.dev/v/${corpo.code}`)
    expect(corpo.deckParam).toBe(`${corpo.code}.${corpo.hostToken}`)
    expect(typeof corpo.expiresAt).toBe('string')
  })

  it('recusa criação sem chave de admin', async () => {
    const resposta = await app.inject({ method: 'POST', url: '/rooms', payload: {} })
    expect(resposta.statusCode).toBe(401)
    expect(resposta.json().error).toBe('nao_autorizado')
  })

  it('recusa criação com chave de admin errada', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: '/rooms',
      headers: { 'x-admin-key': 'errada' },
      payload: {},
    })
    expect(resposta.statusCode).toBe(401)
  })

  it('aceita ttlHours e reflete na expiração', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: '/rooms',
      headers: { 'x-admin-key': 'chave-secreta' },
      payload: { ttlHours: 2 },
    })
    expect(resposta.statusCode).toBe(201)
    const expiraEm = new Date(resposta.json().expiresAt).getTime()
    const daquiADuasHoras = Date.now() + 2 * 60 * 60 * 1000
    expect(Math.abs(expiraEm - daquiADuasHoras)).toBeLessThan(5000)
  })
})

describe('GET /health', () => {
  it('reporta arquivamento desligado quando não há banco', async () => {
    const app = buildApp({ config })
    await app.ready()
    const resposta = await app.inject({ method: 'GET', url: '/health' })
    expect(resposta.statusCode).toBe(200)
    expect(resposta.json()).toMatchObject({ ok: true, archive: 'off', rooms: 0 })
    await app.close()
  })
})
