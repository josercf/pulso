// @vitest-environment jsdom
// @ts-expect-error flag lida pelo próprio cliente
globalThis.__PULSO_SEM_AUTOSTART__ = true

import { beforeEach, describe, expect, it, vi } from 'vitest'

class FakeEventSource {
  static instancias: FakeEventSource[] = []
  listeners = new Map<string, (e: MessageEvent) => void>()
  fechada = false
  constructor(readonly url: string) {
    FakeEventSource.instancias.push(this)
  }
  addEventListener(tipo: string, handler: (e: MessageEvent) => void) {
    this.listeners.set(tipo, handler)
  }
  close() {
    this.fechada = true
  }
  emitir(tipo: string, dados: unknown) {
    this.listeners.get(tipo)?.({ data: JSON.stringify(dados) } as MessageEvent)
  }
}

function montarQuiz(quizKey: string, alternativas = 4) {
  document.body.innerHTML = `
    <section class="quiz-slide">
      <div class="quiz-container" data-quiz-key="${quizKey}">
        <ul class="quiz-options">
          ${Array.from({ length: alternativas }, () => '<li></li>').join('')}
        </ul>
        <div class="quiz-vote"></div>
      </div>
    </section>`
  return document.querySelector<HTMLElement>('.quiz-container')!
}

async function carregarCliente() {
  await import('../../src/client/client.js')
  // @ts-expect-error o cliente se anexa a window
  return window.PulsoClient as {
    create: (opts: Record<string, unknown>) => {
      start: () => void
      stop: () => void
      handleSlide: (slide: Element) => Promise<void>
      reveal: () => Promise<void>
    }
  }
}

describe('cliente do deck', () => {
  beforeEach(() => {
    FakeEventSource.instancias = []
    localStorage.clear()
    document.body.innerHTML = ''
    vi.resetModules()
  })

  it('sem sessão gravada, não chama o serviço nem toca no DOM', async () => {
    montarQuiz('aula01-quiz1')
    const fetchFalso = vi.fn()
    const cliente = (await carregarCliente()).create({
      fetch: fetchFalso,
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })

    cliente.start()
    expect(fetchFalso).not.toHaveBeenCalled()
    expect(FakeEventSource.instancias).toHaveLength(0)
    expect(document.querySelector('.pulso-area')).toBeNull()
  })

  it('grava a sessão vinda da url e limpa o parâmetro', async () => {
    const replaceState = vi.fn()
    const cliente = (await carregarCliente()).create({
      fetch: vi.fn(),
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '?pulso=X7K2QP.tokensecreto', pathname: '/aula01.html' },
      history: { replaceState },
    })

    cliente.start()
    expect(localStorage.getItem('pulso.session')).toBe('X7K2QP.tokensecreto')
    expect(replaceState).toHaveBeenCalled()
  })

  it('abre a rodada ao entrar no slide e injeta o qr', async () => {
    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const fetchFalso = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ roundId: 'r1', optionCount: 4, status: 'aberta', recebidos: 0 }),
    })

    const cliente = (await carregarCliente()).create({
      fetch: fetchFalso,
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })
    cliente.start()
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)

    expect(fetchFalso).toHaveBeenCalledWith(
      'https://vote.jrcf.dev/rooms/X7K2QP/rounds',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-host-token': 'tokensecreto' }),
      }),
    )
    const img = document.querySelector<HTMLImageElement>('.pulso-qr')
    expect(img?.src).toBe('https://vote.jrcf.dev/v/X7K2QP/qr.svg')
  })

  it('atualiza o contador de votos recebidos sem mostrar distribuição', async () => {
    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const cliente = (await carregarCliente()).create({
      fetch: vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ roundId: 'r1', optionCount: 4, status: 'aberta', recebidos: 0 }),
      }),
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })
    cliente.start()
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)

    FakeEventSource.instancias[0]?.emitir('apuracao', { roundId: 'r1', recebidos: 17 })
    expect(document.querySelector('.pulso-contador')?.textContent).toContain('17')
    expect(document.querySelector('.pulso-barra')).toBeNull()
  })

  it('desenha as barras percentuais quando a rodada é revelada', async () => {
    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const cliente = (await carregarCliente()).create({
      fetch: vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ roundId: 'r1', optionCount: 4, status: 'aberta', recebidos: 0 }),
      }),
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })
    cliente.start()
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)

    FakeEventSource.instancias[0]?.emitir('rodada-revelada', {
      roundId: 'r1',
      counts: [1, 3, 0, 0],
      total: 4,
    })

    const barras = document.querySelectorAll<HTMLElement>('.pulso-barra')
    expect(barras).toHaveLength(4)
    expect(barras[1]?.style.width).toBe('75%')
    expect(document.querySelectorAll('.pulso-percentual')[1]?.textContent).toBe('75%')
  })

  it('falha ao abrir a rodada remove a área de votação e não lança', async () => {
    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const cliente = (await carregarCliente()).create({
      fetch: vi.fn().mockRejectedValue(new Error('sem rede')),
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })
    cliente.start()

    await expect(
      cliente.handleSlide(document.querySelector('.quiz-slide')!),
    ).resolves.toBeUndefined()
    expect(document.querySelector('.pulso-area')).toBeNull()
  })

  it('ignora slide sem data-quiz-key', async () => {
    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    document.body.innerHTML = '<section class="content-slide"><p>teoria</p></section>'
    const fetchFalso = vi.fn()
    const cliente = (await carregarCliente()).create({
      fetch: fetchFalso,
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })
    cliente.start()
    await cliente.handleSlide(document.querySelector('.content-slide')!)
    expect(fetchFalso).not.toHaveBeenCalled()
  })
})
