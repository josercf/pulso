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

  it('limpa a url mantendo outros parâmetros: pulso sozinho', async () => {
    const replaceState = vi.fn()
    const cliente = (await carregarCliente()).create({
      fetch: vi.fn(),
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '?pulso=X7K2QP.tokensecreto', pathname: '/aula01.html' },
      history: { replaceState },
    })

    cliente.start()
    expect(replaceState).toHaveBeenCalledWith(null, '', '/aula01.html')
  })

  it('limpa a url mantendo outros parâmetros: pulso primeiro, com outro depois', async () => {
    const replaceState = vi.fn()
    const cliente = (await carregarCliente()).create({
      fetch: vi.fn(),
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: {
        search: '?pulso=X7K2QP.tokensecreto&tema=escuro',
        pathname: '/aula01.html',
      },
      history: { replaceState },
    })

    cliente.start()
    expect(replaceState).toHaveBeenCalledWith(null, '', '/aula01.html?tema=escuro')
  })

  it('limpa a url mantendo outros parâmetros: pulso por último, com outro antes', async () => {
    const replaceState = vi.fn()
    const cliente = (await carregarCliente()).create({
      fetch: vi.fn(),
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: {
        search: '?tema=escuro&pulso=X7K2QP.tokensecreto',
        pathname: '/aula01.html',
      },
      history: { replaceState },
    })

    cliente.start()
    expect(replaceState).toHaveBeenCalledWith(null, '', '/aula01.html?tema=escuro')
  })

  it('limpa a url mantendo outros parâmetros: pulso entre dois outros', async () => {
    const replaceState = vi.fn()
    const cliente = (await carregarCliente()).create({
      fetch: vi.fn(),
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: {
        search: '?a=1&pulso=X7K2QP.tokensecreto&b=2',
        pathname: '/aula01.html',
      },
      history: { replaceState },
    })

    cliente.start()
    expect(replaceState).toHaveBeenCalledWith(null, '', '/aula01.html?a=1&b=2')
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

  it('sessão gravada mal formada é tratada como ausência de sessão', async () => {
    const valoresInvalidos = ['semponto', 'a.', '.b', 'a.b.c']
    for (const valor of valoresInvalidos) {
      localStorage.clear()
      localStorage.setItem('pulso.session', valor)
      document.body.innerHTML = ''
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
    }
  })

  it('falha ao ler o storage é tratada como ausência de sessão', async () => {
    montarQuiz('aula01-quiz1')
    const storageQueLanca = {
      getItem: () => {
        throw new Error('storage bloqueado')
      },
      setItem: () => {
        throw new Error('storage bloqueado')
      },
    }
    const fetchFalso = vi.fn()
    const cliente = (await carregarCliente()).create({
      fetch: fetchFalso,
      storage: storageQueLanca,
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })

    cliente.start()
    expect(fetchFalso).not.toHaveBeenCalled()
    expect(document.querySelector('.pulso-area')).toBeNull()
  })

  it('resposta não-ok ao abrir a rodada remove a área de votação sem lançar', async () => {
    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const cliente = (await carregarCliente()).create({
      fetch: vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({ error: 'muitas_requisicoes' }),
      }),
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

  it('depois de três eventos de erro consecutivos do sse, a área de votação é removida', async () => {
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
    expect(document.querySelector('.pulso-area')).not.toBeNull()

    const fonte = FakeEventSource.instancias[0]!
    fonte.emitir('error', {})
    fonte.emitir('error', {})
    expect(document.querySelector('.pulso-area')).not.toBeNull()

    fonte.emitir('error', {})
    expect(document.querySelector('.pulso-area')).toBeNull()
    expect(fonte.fechada).toBe(true)
  })

  it('erros do sse só desligam quando são consecutivos de verdade: um sucesso no meio zera a conta', async () => {
    // Uma aula dura três horas e meia. Três quedas de rede sem relação nenhuma
    // entre si, espalhadas por esse tempo todo, não podem matar o contador ao
    // vivo. Só uma sequência ininterrupta de falhas pode.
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

    const fonte = FakeEventSource.instancias[0]!
    fonte.emitir('error', {})
    fonte.emitir('error', {})

    // Sinal de vida: o stream voltou a entregar evento.
    fonte.emitir('apuracao', { roundId: 'r1', recebidos: 12 })
    expect(document.querySelector('.pulso-contador')?.textContent).toContain('12')

    // Mais duas falhas. Na contagem antiga, que só sabia acumular, estas duas
    // somadas às duas de antes já teriam derrubado a área de votação aqui.
    fonte.emitir('error', {})
    fonte.emitir('error', {})
    expect(document.querySelector('.pulso-area')).not.toBeNull()
    expect(fonte.fechada).toBe(false)

    // Agora sim, a terceira consecutiva desde o último sinal de vida.
    fonte.emitir('error', {})
    expect(document.querySelector('.pulso-area')).toBeNull()
    expect(fonte.fechada).toBe(true)
  })

  it('o evento open também zera a conta de falhas do sse', async () => {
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

    const fonte = FakeEventSource.instancias[0]!
    fonte.emitir('error', {})
    fonte.emitir('error', {})
    fonte.emitir('open', {})
    fonte.emitir('error', {})
    fonte.emitir('error', {})

    expect(document.querySelector('.pulso-area')).not.toBeNull()
    expect(fonte.fechada).toBe(false)
  })

  it('uma rodada que abre depois de uma falha religa o stream, sem barulho na projeção', async () => {
    // Sem caminho de volta, uma única falha ao abrir rodada deixava o contador
    // projetado congelado no valor de abertura por todas as perguntas
    // seguintes, e quem apresenta não via sinal nenhum de que algo mudou.
    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const fetchFalso = vi
      .fn()
      .mockRejectedValueOnce(new Error('sem rede'))
      .mockResolvedValue({
        ok: true,
        json: async () => ({ roundId: 'r2', optionCount: 4, status: 'aberta', recebidos: 0 }),
      })

    const cliente = (await carregarCliente()).create({
      fetch: fetchFalso,
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })
    cliente.start()
    expect(FakeEventSource.instancias).toHaveLength(1)

    // Primeira rodada falha: desliga tudo, inclusive o stream.
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)
    expect(document.querySelector('.pulso-area')).toBeNull()
    expect(FakeEventSource.instancias[0]?.fechada).toBe(true)

    // Slide seguinte, com o serviço de volta: a área reaparece e o stream religa.
    montarQuiz('aula01-quiz2', 4)
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)

    expect(document.querySelector('.pulso-area')).not.toBeNull()
    expect(FakeEventSource.instancias).toHaveLength(2)

    const novaFonte = FakeEventSource.instancias[1]!
    novaFonte.emitir('apuracao', { roundId: 'r2', recebidos: 9 })
    expect(document.querySelector('.pulso-contador')?.textContent).toContain('9')
  })

  it('depois de três falhas do sse, a rodada seguinte religa o stream com a conta zerada', async () => {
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

    const fonte = FakeEventSource.instancias[0]!
    fonte.emitir('error', {})
    fonte.emitir('error', {})
    fonte.emitir('error', {})
    expect(document.querySelector('.pulso-area')).toBeNull()

    montarQuiz('aula01-quiz2', 4)
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)
    expect(FakeEventSource.instancias).toHaveLength(2)
    expect(document.querySelector('.pulso-area')).not.toBeNull()

    const novaFonte = FakeEventSource.instancias[1]!
    novaFonte.emitir('error', {})
    novaFonte.emitir('error', {})
    expect(document.querySelector('.pulso-area')).not.toBeNull()
  })

  it('reveal() bem sucedido desenha as barras a partir da resposta', async () => {
    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const fetchFalso = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ roundId: 'r1', optionCount: 4, status: 'aberta', recebidos: 0 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ counts: [2, 1, 0, 1], total: 4 }),
      })

    const cliente = (await carregarCliente()).create({
      fetch: fetchFalso,
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })
    cliente.start()
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)
    await cliente.reveal()

    expect(fetchFalso).toHaveBeenNthCalledWith(
      2,
      'https://vote.jrcf.dev/rounds/r1/reveal',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-host-token': 'tokensecreto' }),
      }),
    )
    const barras = document.querySelectorAll<HTMLElement>('.pulso-barra')
    expect(barras).toHaveLength(4)
    expect(barras[0]?.style.width).toBe('50%')
  })

  it('reveal() com falha de rede não lança e não desenha nada', async () => {
    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const fetchFalso = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ roundId: 'r1', optionCount: 4, status: 'aberta', recebidos: 0 }),
      })
      .mockRejectedValueOnce(new Error('sem rede'))

    const cliente = (await carregarCliente()).create({
      fetch: fetchFalso,
      EventSourceImpl: FakeEventSource,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })
    cliente.start()
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)

    await expect(cliente.reveal()).resolves.toBeUndefined()
    expect(document.querySelector('.pulso-barra')).toBeNull()
  })

  it('falha ao construir o EventSource desliga só as atualizações ao vivo', async () => {
    class FakeEventSourceQueLanca {
      constructor() {
        throw new Error('csp bloqueou a conexão cross-origin')
      }
    }

    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const fetchFalso = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ roundId: 'r1', optionCount: 4, status: 'aberta', recebidos: 0 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ counts: [1, 3, 0, 0], total: 4 }),
      })

    const cliente = (await carregarCliente()).create({
      fetch: fetchFalso,
      EventSourceImpl: FakeEventSourceQueLanca,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })

    cliente.start()
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)

    expect(fetchFalso).toHaveBeenNthCalledWith(
      1,
      'https://vote.jrcf.dev/rooms/X7K2QP/rounds',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(document.querySelector('.pulso-qr')).not.toBeNull()

    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'v' }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(fetchFalso).toHaveBeenNthCalledWith(
      2,
      'https://vote.jrcf.dev/rounds/r1/reveal',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(document.querySelectorAll('.pulso-barra')).toHaveLength(4)
  })

  it('falha ao construir o EventSource ainda permite revelar clicando na alternativa', async () => {
    class FakeEventSourceQueLanca {
      constructor() {
        throw new Error('csp bloqueou a conexão cross-origin')
      }
    }

    localStorage.setItem('pulso.session', 'X7K2QP.tokensecreto')
    montarQuiz('aula01-quiz1', 4)
    const fetchFalso = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ roundId: 'r1', optionCount: 4, status: 'aberta', recebidos: 0 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ counts: [1, 3, 0, 0], total: 4 }),
      })

    const cliente = (await carregarCliente()).create({
      fetch: fetchFalso,
      EventSourceImpl: FakeEventSourceQueLanca,
      baseUrl: 'https://vote.jrcf.dev',
      location: { search: '' },
    })

    cliente.start()
    await cliente.handleSlide(document.querySelector('.quiz-slide')!)

    const opcao = document.querySelector('.quiz-options li')!
    opcao.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(fetchFalso).toHaveBeenNthCalledWith(
      2,
      'https://vote.jrcf.dev/rounds/r1/reveal',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(document.querySelectorAll('.pulso-barra')).toHaveLength(4)
  })
})
