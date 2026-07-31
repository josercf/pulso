import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { loadConfig } from '../../src/config.js'
import { MAX_VOTOS_POR_MINUTO } from '../../src/routes/votes.js'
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

  describe('limite de votos por minuto', () => {
    async function votar(voterId: string, optionIndex: number, cabecalhos = {}) {
      return app.inject({
        method: 'POST',
        url: `/rooms/${code}/votes`,
        headers: cabecalhos,
        payload: { optionIndex, voterId },
      })
    }

    it('uma turma inteira atrás de um único endereço vota sem esbarrar no limite', async () => {
      // O caso que quebrava em sala: o WiFi do campus faz NAT de todos os
      // celulares em um IP só. Quarenta pessoas, cada uma trocando o voto cinco
      // vezes na mesma pergunta, disparando ao mesmo tempo. Com o teto antigo de
      // trinta por minuto, o voto de número 31 já vinha 429 e o contador
      // projetado congelava no meio da primeira pergunta.
      await abrirRodada()
      const VOTANTES = 40
      const TROCAS_POR_VOTANTE = 5

      const disparos = []
      for (let votante = 0; votante < VOTANTES; votante += 1) {
        for (let troca = 0; troca < TROCAS_POR_VOTANTE; troca += 1) {
          disparos.push(votar(`v_${votante}`, troca % 4))
        }
      }
      const respostas = await Promise.all(disparos)

      expect(respostas).toHaveLength(VOTANTES * TROCAS_POR_VOTANTE)
      expect(respostas.every((r) => r.statusCode === 202)).toBe(true)

      const rodada = app.store.getRoom(code).rounds.get('q1')
      expect(rodada?.voters.size).toBe(VOTANTES)
      const somaDosContadores = (rodada?.counts ?? []).reduce((a, b) => a + b, 0)
      expect(somaDosContadores).toBe(VOTANTES)
    })

    it('o teto vigente é o de MAX_VOTOS_POR_MINUTO, e a requisição seguinte leva 429', async () => {
      await abrirRodada()
      for (let i = 0; i < MAX_VOTOS_POR_MINUTO; i += 1) {
        const resposta = await votar(`v_${i}`, i % 4)
        // Só falha na primeira divergência, para não despejar milhares de linhas.
        if (resposta.statusCode !== 202) {
          expect({ i, status: resposta.statusCode }).toEqual({ i, status: 202 })
        }
      }

      const excedente = await votar('v_excedente', 0)
      expect(excedente.statusCode).toBe(429)
      expect(excedente.json().error).toBe('muitas_requisicoes')
    })

    it('x-forwarded-for forjado não ganha um balde novo', async () => {
      // Em produção o serviço só é alcançado pelo nginx-proxy-manager, que
      // acrescenta o endereço real do cliente ao fim do X-Forwarded-For. Um
      // cliente que forja a entrada da esquerda produz exatamente o cabeçalho
      // montado aqui. Com trustProxy: true o Fastify pegaria a entrada forjada e
      // entregaria um balde limpo a cada requisição; com a contagem de saltos
      // vale só o que o nosso proxy acrescentou.
      await abrirRodada()
      for (let i = 0; i < MAX_VOTOS_POR_MINUTO; i += 1) {
        await votar(`v_${i}`, i % 4)
      }
      expect((await votar('v_sem_cabecalho', 0)).statusCode).toBe(429)

      const forjado = await votar('v_forjado', 0, {
        'x-forwarded-for': '203.0.113.9, 127.0.0.1',
      })
      expect(forjado.statusCode).toBe(429)
      expect(forjado.json().error).toBe('muitas_requisicoes')

      const outroForjado = await votar('v_forjado_2', 0, {
        'x-forwarded-for': '198.51.100.7, 127.0.0.1',
      })
      expect(outroForjado.statusCode).toBe(429)
    })
  })
})
