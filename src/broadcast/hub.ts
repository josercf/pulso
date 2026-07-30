export interface HubEvent {
  event: string
  data: unknown
}

export type Subscriber = (evento: HubEvent) => void

export interface HubOptions {
  /** Janela de agregação da apuração, para não gerar um flush por voto. */
  tallyIntervalMs?: number
}

export class Hub {
  private readonly salas = new Map<string, Set<Subscriber>>()
  private readonly tallyPendente = new Map<string, { roundId: string; recebidos: number }>()
  private readonly tallyTimers = new Map<string, NodeJS.Timeout>()
  private readonly tallyIntervalMs: number

  constructor(options: HubOptions = {}) {
    this.tallyIntervalMs = options.tallyIntervalMs ?? 250
  }

  subscribe(roomCode: string, send: Subscriber): () => void {
    let assinantes = this.salas.get(roomCode)
    if (!assinantes) {
      assinantes = new Set()
      this.salas.set(roomCode, assinantes)
    }
    assinantes.add(send)

    return () => {
      const atuais = this.salas.get(roomCode)
      if (!atuais) return
      atuais.delete(send)
      if (atuais.size === 0) this.salas.delete(roomCode)
    }
  }

  publish(roomCode: string, event: string, data: unknown): void {
    const assinantes = this.salas.get(roomCode)
    if (!assinantes) return
    for (const send of assinantes) {
      // Uma conexão morta nunca pode impedir a entrega para as demais.
      try {
        send({ event, data })
      } catch {
        /* ignorado de propósito */
      }
    }
  }

  publishTally(roomCode: string, roundId: string, recebidos: number): void {
    this.tallyPendente.set(roomCode, { roundId, recebidos })
    if (this.tallyTimers.has(roomCode)) return

    const timer = setTimeout(() => {
      this.tallyTimers.delete(roomCode)
      this.flushPendingTally(roomCode)
    }, this.tallyIntervalMs)
    timer.unref?.()
    this.tallyTimers.set(roomCode, timer)
  }

  /**
   * Publica agora a apuração pendente da sala, sem esperar a janela de
   * agregação, e cancela o timer futuro. Precisa ser chamado antes de
   * qualquer evento que mude o estado da rodada (revelação ou abertura de
   * outra rodada): sem isso, a apuração pendente vaza atrasada depois do
   * evento que já tornou aquele número obsoleto, ou é sobrescrita em
   * silêncio pela rodada seguinte, porque a fila é por sala, não por rodada.
   */
  flushTally(roomCode: string): void {
    const timer = this.tallyTimers.get(roomCode)
    if (timer) {
      clearTimeout(timer)
      this.tallyTimers.delete(roomCode)
    }
    this.flushPendingTally(roomCode)
  }

  private flushPendingTally(roomCode: string): void {
    const pendente = this.tallyPendente.get(roomCode)
    if (!pendente) return
    this.tallyPendente.delete(roomCode)
    this.publish(roomCode, 'apuracao', pendente)
  }

  subscriberCount(roomCode: string): number {
    return this.salas.get(roomCode)?.size ?? 0
  }

  close(): void {
    for (const timer of this.tallyTimers.values()) clearTimeout(timer)
    this.tallyTimers.clear()
    this.tallyPendente.clear()
    this.salas.clear()
  }
}
