import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'

const config = loadConfig({
  ADMIN_KEY: 'chave-secreta',
  PUBLIC_BASE_URL: 'http://localhost',
  LOG_LEVEL: 'silent',
})

/** Lê o corpo SSE até juntar a quantidade pedida de eventos ou estourar o tempo. */
async function lerEventos(url: string, quantidade: number, timeoutMs = 3000) {
  const controller = new AbortController()
  const resposta = await fetch(url, {
    headers: { accept: 'text/event-stream' },
    signal: controller.signal,
  })
  const leitor = resposta.body!.getReader()
  const decoder = new TextDecoder()
  const eventos: Array<{ event: string; data: unknown }> = []
  let buffer = ''
  const limite = Date.now() + timeoutMs

  while (eventos.length < quantidade && Date.now() < limite) {
    const { value, done } = await leitor.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    let corte = buffer.indexOf('\n\n')
    while (corte !== -1) {
      const bloco = buffer.slice(0, corte)
      buffer = buffer.slice(corte + 2)
      const linhaEvento = bloco.split('\n').find((l) => l.startsWith('event: '))
      const linhaDados = bloco.split('\n').find((l) => l.startsWith('data: '))
      if (linhaEvento && linhaDados) {
        eventos.push({
          event: linhaEvento.slice(7),
          data: JSON.parse(linhaDados.slice(6)),
        })
      }
      corte = buffer.indexOf('\n\n')
    }
  }

  controller.abort()
  return eventos
}

describe('GET /rooms/:code/stream', () => {
  let app: FastifyInstance
  let base: string
  let code: string
  let hostToken: string

  beforeEach(async () => {
    app = buildApp({ config })
    await app.listen({ port: 0, host: '127.0.0.1' })
    const endereco = app.server.address()
    if (typeof endereco === 'string' || endereco === null) throw new Error('sem porta')
    base = `http://127.0.0.1:${endereco.port}`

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

  it('envia o estado da sala assim que conecta', async () => {
    const eventos = await lerEventos(`${base}/rooms/${code}/stream`, 1)
    expect(eventos[0]?.event).toBe('sala')
    expect(eventos[0]?.data).toMatchObject({ code, round: null })
  })

  it('responde 404 em sala inexistente', async () => {
    const resposta = await fetch(`${base}/rooms/ZZZZZZ/stream`)
    expect(resposta.status).toBe(404)
  })

  it('emite rodada-aberta, apuração e rodada-revelada nessa ordem', async () => {
    const promessa = lerEventos(`${base}/rooms/${code}/stream`, 4)
    await new Promise((r) => setTimeout(r, 100))

    const abertura = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'q1', optionCount: 4 },
    })
    const roundId = abertura.json().roundId as string

    await app.inject({
      method: 'POST',
      url: `/rooms/${code}/votes`,
      payload: { optionIndex: 1, voterId: 'v1' },
    })
    await new Promise((r) => setTimeout(r, 400))

    await app.inject({
      method: 'POST',
      url: `/rounds/${roundId}/reveal`,
      headers: { 'x-host-token': hostToken },
    })

    const eventos = await promessa
    expect(eventos.map((e) => e.event)).toEqual([
      'sala',
      'rodada-aberta',
      'apuracao',
      'rodada-revelada',
    ])
  })

  it('a apuração de rodada aberta não carrega a distribuição por alternativa', async () => {
    const promessa = lerEventos(`${base}/rooms/${code}/stream`, 3)
    await new Promise((r) => setTimeout(r, 100))

    await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'q1', optionCount: 4 },
    })
    for (const voterId of ['v1', 'v2', 'v3']) {
      await app.inject({
        method: 'POST',
        url: `/rooms/${code}/votes`,
        payload: { optionIndex: 1, voterId },
      })
    }

    const eventos = await promessa
    const apuracao = eventos.find((e) => e.event === 'apuracao')
    expect(apuracao?.data).toEqual({ roundId: expect.any(String), recebidos: 3 })
    expect(JSON.stringify(apuracao?.data)).not.toContain('counts')
  })

  it('emite rodada-encerrada quando outra rodada é aberta', async () => {
    const promessa = lerEventos(`${base}/rooms/${code}/stream`, 4)
    await new Promise((r) => setTimeout(r, 100))

    for (const questionKey of ['q1', 'q2']) {
      await app.inject({
        method: 'POST',
        url: `/rooms/${code}/rounds`,
        headers: { 'x-host-token': hostToken },
        payload: { questionKey, optionCount: 4 },
      })
    }

    const eventos = await promessa
    expect(eventos.map((e) => e.event)).toContain('rodada-encerrada')
  })
})
