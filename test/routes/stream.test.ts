import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { loadConfig } from '../../src/config.js'
import { buildApp } from '../../src/server.js'

const config = loadConfig({
  ADMIN_KEY: 'chave-secreta',
  PUBLIC_BASE_URL: 'http://localhost',
  LOG_LEVEL: 'silent',
})

/**
 * Lê o corpo SSE até juntar a quantidade pedida de eventos ou estourar o
 * tempo. O prazo é imposto por um timer que aborta a conexão: sem isso, um
 * `leitor.read()` bloqueado à espera de mais bytes nunca devolve o controle
 * para checar o relógio, e a promessa nunca resolve enquanto a quantidade
 * pedida não chegar. Abortar por prazo é esperado quando se testa a
 * ausência de um evento (ele não deveria mesmo chegar).
 */
async function lerEventos(url: string, quantidade: number, timeoutMs = 3000) {
  const controller = new AbortController()
  const cronometro = setTimeout(() => controller.abort(), timeoutMs)
  const eventos: Array<{ event: string; data: unknown }> = []

  try {
    const resposta = await fetch(url, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    })
    const leitor = resposta.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (eventos.length < quantidade) {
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
  } catch {
    /* conexão abortada pelo cronômetro ou pelo fim do teste: leitura encerra sem erro */
  } finally {
    clearTimeout(cronometro)
    controller.abort()
  }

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
    const corpo = await resposta.json()
    expect(corpo.error).toBe('sala_inexistente')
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

  it('esvazia a apuração pendente antes de revelar dentro da janela de agregação', async () => {
    // Pede um quinto evento de propósito: se a apuração pendente vazasse
    // atrasada pelo timer original de 250ms (o bug relatado), ela chegaria
    // depois de rodada-revelada, como esse evento extra. lerEventos aborta a
    // conexão no prazo, então a ausência do quinto evento não depende de um
    // sleep escolhido a dedo para "passar por sorte" — é o próprio prazo de
    // leitura que garante que, se nada mais chegou até ali, nada chegou.
    const promessa = lerEventos(`${base}/rooms/${code}/stream`, 5, 700)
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
    // Revela imediatamente, sem esperar a janela de agregação de 250ms: é
    // exatamente a corrida que faz uma apuração pendente vazar depois da
    // revelação se o Hub não a esvaziar (flush) antes de publicar
    // rodada-revelada.
    await app.inject({
      method: 'POST',
      url: `/rounds/${roundId}/reveal`,
      headers: { 'x-host-token': hostToken },
    })

    const eventos = await promessa
    // A apuração pendente é entregue na hora, antes da revelação, e nunca
    // depois: por isso ela aparece uma única vez, na terceira posição.
    expect(eventos.map((e) => e.event)).toEqual([
      'sala',
      'rodada-aberta',
      'apuracao',
      'rodada-revelada',
    ])
    expect(eventos[2]?.data).toEqual({ roundId, recebidos: 1 })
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

    const primeiraAbertura = await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'q1', optionCount: 4 },
    })
    const primeiroRoundId = primeiraAbertura.json().roundId as string

    await app.inject({
      method: 'POST',
      url: `/rooms/${code}/rounds`,
      headers: { 'x-host-token': hostToken },
      payload: { questionKey: 'q2', optionCount: 4 },
    })

    const eventos = await promessa
    const encerrada = eventos.find((e) => e.event === 'rodada-encerrada')
    // Precisa ser exatamente a primeira rodada: a detecção é por identidade,
    // comparando a rodada que estava aberta antes com a que abriu agora, e
    // não uma heurística de relógio. Um teste que só checasse o nome do
    // evento passaria mesmo se essa comparação regredisse para um id errado.
    expect(encerrada?.data).toEqual({ roundId: primeiroRoundId })
  })
})

describe('GET /rooms/:code/stream com origem permitida configurada', () => {
  const configComOrigem = loadConfig({
    ADMIN_KEY: 'chave-secreta',
    PUBLIC_BASE_URL: 'http://localhost',
    ALLOWED_ORIGINS: 'http://deck.exemplo',
    LOG_LEVEL: 'silent',
  })

  let app: FastifyInstance
  let base: string
  let code: string

  beforeEach(async () => {
    app = buildApp({ config: configComOrigem })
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
  })

  afterEach(async () => {
    await app.close()
  })

  it('inclui o cabeçalho de CORS na resposta do stream', async () => {
    // O deck vive em outra origem e conecta via EventSource. Sem o
    // Access-Control-Allow-Origin nessa resposta especificamente (o writeHead
    // manual do stream não herda o que o @fastify/cors já calculou), o
    // navegador bloqueia a conexão sem erro nenhum do lado do servidor.
    const resposta = await fetch(`${base}/rooms/${code}/stream`, {
      headers: { origin: 'http://deck.exemplo', accept: 'text/event-stream' },
    })
    expect(resposta.headers.get('access-control-allow-origin')).toBe('http://deck.exemplo')
    await resposta.body?.cancel()
  })
})
