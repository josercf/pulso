import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'

const config = loadConfig({
  ADMIN_KEY: 'chave-secreta',
  PUBLIC_BASE_URL: 'https://vote.jrcf.dev',
  LOG_LEVEL: 'silent',
})

describe('POST /rooms/:code/votes', () => {
  let app: FastifyInstance
  let code: string
  let hostToken: string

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
    hostToken = sala.json().hostToken
  })

  afterEach(async () => {
    await app.close()
  })

  async function abrirRodada(optionCount = 4) {
    return app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'q1', optionCount },
    })
  }

  it('aceita voto e responde 202', async () => {
    await abrirRodada()
    const resposta = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/votes`,
      payload: { optionIndex: 1, voterId: 'v_abc' },
    })

    expect(resposta.statusCode).toBe(202)
    expect(resposta.json()).toEqual({ ok: true, optionIndex: 1 })
  })

  it('a resposta do voto não devolve a apuração', async () => {
    await abrirRodada()
    await app.inject({
      method: 'POST',
      url: `/rooms/${code}/votes`,
      payload: { optionIndex: 1, voterId: 'v1' },
    })
    const resposta = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/votes`,
      payload: { optionIndex: 2, voterId: 'v2' },
    })

    const corpo = JSON.stringify(resposta.json())
    expect(corpo).not.toContain('counts')
    expect(corpo).not.toContain('recebidos')
  })

  it('responde 409 sem rodada aberta', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/votes`,
      payload: { optionIndex: 0, voterId: 'v1' },
    })
    expect(resposta.statusCode).toBe(409)
    expect(resposta.json().error).toBe('sem_rodada_aberta')
  })

  it('responde 404 em sala inexistente', async () => {
    const resposta = await app.inject({
      method: 'POST',
      url: '/rooms/ZZZZZZ/votes',
      payload: { optionIndex: 0, voterId: 'v1' },
    })
    expect(resposta.statusCode).toBe(404)
    expect(resposta.json().error).toBe('sala_inexistente')
  })

  it('responde 400 para alternativa fora da faixa', async () => {
    await abrirRodada(3)
    const resposta = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/votes`,
      payload: { optionIndex: 5, voterId: 'v1' },
    })
    expect(resposta.statusCode).toBe(400)
    expect(resposta.json().error).toBe('opcao_invalida')
  })

  it('responde 400 sem voterId', async () => {
    await abrirRodada()
    const resposta = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/votes`,
      payload: { optionIndex: 0 },
    })
    expect(resposta.statusCode).toBe(400)
    expect(resposta.json().error).toBe('voter_id_ausente')
  })

  it('trocar o voto não infla o total', async () => {
    await abrirRodada()
    for (const optionIndex of [0, 1, 2, 3]) {
      await app.inject({
        method: 'POST',
        url: `/rooms/${code}/votes`,
        payload: { optionIndex, voterId: 'v1' },
      })
    }
    const sala = app.store.getRoom(code)
    const rodada = sala.rounds.get('q1')
    expect(rodada?.voters.size).toBe(1)
    expect(rodada?.counts).toEqual([0, 0, 0, 1])
  })
})
