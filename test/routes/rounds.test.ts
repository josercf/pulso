import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'

const config = loadConfig({
  ADMIN_KEY: 'chave-secreta',
  PUBLIC_BASE_URL: 'https://vote.jrcf.dev',
  LOG_LEVEL: 'silent',
})

async function criarSala(app: FastifyInstance) {
  const resposta = await app.inject({
    method: 'POST',
    url: '/rooms',
    headers: { 'x-admin-key': 'chave-secreta' },
    payload: {},
  })
  return resposta.json() as { code: string; hostToken: string }
}

describe('rotas de rodada', () => {
  let app: FastifyInstance
  let code: string
  let hostToken: string

  beforeEach(async () => {
    app = buildApp({ config })
    await app.ready()
    const sala = await criarSala(app)
    code = sala.code
    hostToken = sala.hostToken
  })

  afterEach(async () => {
    await app.close()
  })

  it('abre rodada nova com 201', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'aula01-quiz1', optionCount: 4 },
    })

    expect(resposta.statusCode).toBe(201)
    expect(resposta.json()).toMatchObject({
      questionKey: 'aula01-quiz1',
      optionCount: 4,
      status: 'aberta',
      recebidos: 0,
      counts: null,
      total: null,
    })
    expect(typeof resposta.json().roundId).toBe('string')
    const corpo = resposta.json() as { openedAt: string }
    expect(typeof corpo.openedAt).toBe('string')
    expect(new Date(corpo.openedAt).toISOString()).toBe(corpo.openedAt)
  })

  it('reabrir a mesma questionKey responde 200', async () => {
    const payload = { questionKey: 'aula01-quiz1', optionCount: 4 }
    const primeira = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload,
    })
    const segunda = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload,
    })

    expect(segunda.statusCode).toBe(200)
    expect(segunda.json().roundId).toBe(primeira.json().roundId)
  })

  it('recusa abertura com token de host errado', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': 'errado' },
      payload: { questionKey: 'q1', optionCount: 4 },
    })
    expect(resposta.statusCode).toBe(403)
    expect(resposta.json().error).toBe('token_invalido')
  })

  it('recusa abertura sem token de host', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      payload: { questionKey: 'q1', optionCount: 4 },
    })
    expect(resposta.statusCode).toBe(403)
    expect(resposta.json().error).toBe('token_invalido')
  })

  it('recusa abertura em sala inexistente', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: '/rooms/ZZZZZZ/rounds',
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'q1', optionCount: 4 },
    })
    expect(resposta.statusCode).toBe(404)
    expect(resposta.json().error).toBe('sala_inexistente')
  })

  it('recusa optionCount fora da faixa', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'q1', optionCount: 12 },
    })
    expect(resposta.statusCode).toBe(400)
    expect(resposta.json().error).toBe('option_count_invalido')
  })

  it('revela a rodada e devolve a distribuição', async () => {
    const abertura = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'q1', optionCount: 3 },
    })
    const roundId = abertura.json().roundId as string
    app.store.vote(code, { optionIndex: 0, voterId: 'v1' })
    app.store.vote(code, { optionIndex: 2, voterId: 'v2' })

    const resposta = await app.inject({
      method: 'POST',
      url: `/rounds/${roundId}/reveal`,
      headers: { 'x-host-token': hostToken },
    })

    expect(resposta.statusCode).toBe(200)
    expect(resposta.json()).toMatchObject({
      roundId,
      status: 'revelada',
      counts: [1, 0, 1],
      total: 2,
    })
  })

  it('recusa revelação com token errado', async () => {
    const abertura = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'q1', optionCount: 4 },
    })
    const resposta = await app.inject({
      method: 'POST',
      url: `/rounds/${abertura.json().roundId}/reveal`,
      headers: { 'x-host-token': 'errado' },
    })
    expect(resposta.statusCode).toBe(403)
    expect(resposta.json().error).toBe('token_invalido')
  })

  it('recusa revelação de rodada inexistente', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: '/rounds/nao-existe/reveal',
      headers: { 'x-host-token': hostToken },
    })
    expect(resposta.statusCode).toBe(404)
    expect(resposta.json().error).toBe('rodada_inexistente')
  })
})
