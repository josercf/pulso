import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../../src/server.js'
import { loadConfig } from '../../src/config.js'
import { RoomStore } from '../../src/domain/room-store.js'
import { DomainError } from '../../src/domain/errors.js'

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

  it('aceita ttlHours e reflete na expiração, com relógio injetado', async () => {
    const agoraFixo = new Date('2026-01-01T00:00:00.000Z')
    const storeComRelogioFixo = new RoomStore({ now: () => agoraFixo })
    const appComRelogioFixo = buildApp({ config, store: storeComRelogioFixo })
    await appComRelogioFixo.ready()

    const resposta = await appComRelogioFixo.inject({
      method: 'POST',
      url: '/rooms',
      headers: { 'x-admin-key': 'chave-secreta' },
      payload: { ttlHours: 2 },
    })

    expect(resposta.statusCode).toBe(201)
    expect(resposta.json().expiresAt).toBe('2026-01-01T02:00:00.000Z')

    await appComRelogioFixo.close()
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

  it('expõe cross-origin-resource-policy cross-origin, para o deck em outra origem carregar o client e o QR', async () => {
    const app = buildApp({ config })
    await app.ready()
    const resposta = await app.inject({ method: 'GET', url: '/health' })
    expect(resposta.headers['cross-origin-resource-policy']).toBe('cross-origin')
    await app.close()
  })
})

describe('setErrorHandler', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    app = buildApp({ config })
    // Rotas de teste, isoladas neste app local: nunca vazam para o servidor de produção.
    app.get('/rota-de-teste-domain-error', async () => {
      throw new DomainError('codigo_de_teste', 418, 'mensagem de teste')
    })
    app.get('/rota-de-teste-erro-generico', async () => {
      throw new Error('erro inesperado qualquer')
    })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  it('traduz um DomainError no status e no corpo definidos por ele', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/rota-de-teste-domain-error' })
    expect(resposta.statusCode).toBe(418)
    expect(resposta.json()).toEqual({
      error: 'codigo_de_teste',
      message: 'mensagem de teste',
    })
  })

  it('cai para erro_interno com status 500 quando o erro não é um DomainError', async () => {
    const resposta = await app.inject({ method: 'GET', url: '/rota-de-teste-erro-generico' })
    expect(resposta.statusCode).toBe(500)
    expect(resposta.json()).toEqual({
      error: 'erro_interno',
      message: 'Erro interno do serviço.',
    })
  })
})
