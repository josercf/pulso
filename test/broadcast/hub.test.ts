import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Hub, type HubEvent } from '../../src/broadcast/hub.js'

describe('Hub', () => {
  let hub: Hub

  beforeEach(() => {
    vi.useFakeTimers()
    hub = new Hub({ tallyIntervalMs: 250 })
  })

  afterEach(() => {
    hub.close()
    vi.useRealTimers()
  })

  it('entrega evento a quem assinou a sala', () => {
    const recebidos: HubEvent[] = []
    hub.subscribe('SALA01', (e) => recebidos.push(e))
    hub.publish('SALA01', 'rodada-aberta', { roundId: 'r1' })
    expect(recebidos).toEqual([{ event: 'rodada-aberta', data: { roundId: 'r1' } }])
  })

  it('não entrega evento de outra sala', () => {
    const recebidos: HubEvent[] = []
    hub.subscribe('SALA01', (e) => recebidos.push(e))
    hub.publish('SALA02', 'rodada-aberta', { roundId: 'r1' })
    expect(recebidos).toHaveLength(0)
  })

  it('cancelar a assinatura para de entregar', () => {
    const recebidos: HubEvent[] = []
    const cancelar = hub.subscribe('SALA01', (e) => recebidos.push(e))
    cancelar()
    hub.publish('SALA01', 'rodada-aberta', {})
    expect(recebidos).toHaveLength(0)
    expect(hub.subscriberCount('SALA01')).toBe(0)
  })

  it('agrega apurações do intervalo em um único evento', () => {
    const recebidos: HubEvent[] = []
    hub.subscribe('SALA01', (e) => recebidos.push(e))

    hub.publishTally('SALA01', 'r1', 1)
    hub.publishTally('SALA01', 'r1', 2)
    hub.publishTally('SALA01', 'r1', 3)
    expect(recebidos).toHaveLength(0)

    vi.advanceTimersByTime(250)
    expect(recebidos).toEqual([
      { event: 'apuracao', data: { roundId: 'r1', recebidos: 3 } },
    ])
  })

  it('emite apurações de intervalos diferentes separadamente', () => {
    const recebidos: HubEvent[] = []
    hub.subscribe('SALA01', (e) => recebidos.push(e))

    hub.publishTally('SALA01', 'r1', 1)
    vi.advanceTimersByTime(250)
    hub.publishTally('SALA01', 'r1', 2)
    vi.advanceTimersByTime(250)

    expect(recebidos).toHaveLength(2)
    expect(recebidos[1]?.data).toEqual({ roundId: 'r1', recebidos: 2 })
  })

  it('um assinante que lança erro não derruba os demais', () => {
    const recebidos: HubEvent[] = []
    hub.subscribe('SALA01', () => {
      throw new Error('conexão morta')
    })
    hub.subscribe('SALA01', (e) => recebidos.push(e))
    expect(() => hub.publish('SALA01', 'x', {})).not.toThrow()
    expect(recebidos).toHaveLength(1)
  })

  it('conta assinantes por sala', () => {
    hub.subscribe('SALA01', () => {})
    hub.subscribe('SALA01', () => {})
    hub.subscribe('SALA02', () => {})
    expect(hub.subscriberCount('SALA01')).toBe(2)
    expect(hub.subscriberCount('SALA02')).toBe(1)
  })

  it('flushTally publica a apuração pendente na hora e cancela o timer futuro', () => {
    const recebidos: HubEvent[] = []
    hub.subscribe('SALA01', (e) => recebidos.push(e))

    hub.publishTally('SALA01', 'r1', 5)
    hub.flushTally('SALA01')
    expect(recebidos).toEqual([{ event: 'apuracao', data: { roundId: 'r1', recebidos: 5 } }])

    // O timer original já foi cancelado pelo flush: avançar o relógio além
    // da janela de agregação não pode gerar uma segunda entrega.
    vi.advanceTimersByTime(250)
    expect(recebidos).toHaveLength(1)
  })

  it('flushTally não publica nada quando não há apuração pendente', () => {
    const recebidos: HubEvent[] = []
    hub.subscribe('SALA01', (e) => recebidos.push(e))
    expect(() => hub.flushTally('SALA01')).not.toThrow()
    expect(recebidos).toHaveLength(0)
  })
})
