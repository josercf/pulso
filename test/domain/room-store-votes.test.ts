import { beforeEach, describe, expect, it } from 'vitest'
import { RoomStore } from '../../src/domain/room-store.js'

describe('RoomStore, votos', () => {
  let store: RoomStore
  let code: string
  let token: string

  beforeEach(() => {
    store = new RoomStore({ now: () => new Date('2026-08-04T19:00:00Z') })
    const sala = store.createRoom({})
    code = sala.code
    token = sala.hostToken
    store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
  })

  it('registra voto e incrementa a alternativa', () => {
    const round = store.vote(code, { optionIndex: 2, voterId: 'v1' })
    expect(round.counts).toEqual([0, 0, 1, 0])
    expect(round.voters.size).toBe(1)
  })

  it('o último voto do mesmo votante substitui o anterior', () => {
    store.vote(code, { optionIndex: 0, voterId: 'v1' })
    const round = store.vote(code, { optionIndex: 3, voterId: 'v1' })
    expect(round.counts).toEqual([0, 0, 0, 1])
    expect(round.voters.size).toBe(1)
  })

  it('votantes distintos somam', () => {
    store.vote(code, { optionIndex: 1, voterId: 'v1' })
    store.vote(code, { optionIndex: 1, voterId: 'v2' })
    const round = store.vote(code, { optionIndex: 0, voterId: 'v3' })
    expect(round.counts).toEqual([1, 2, 0, 0])
    expect(round.voters.size).toBe(3)
  })

  it('rejeita alternativa fora da faixa', () => {
    expect(() => store.vote(code, { optionIndex: 4, voterId: 'v1' })).toThrowError(
      expect.objectContaining({ code: 'opcao_invalida', status: 400 }),
    )
    expect(() => store.vote(code, { optionIndex: -1, voterId: 'v1' })).toThrowError(
      expect.objectContaining({ code: 'opcao_invalida' }),
    )
  })

  it('rejeita alternativa não inteira', () => {
    expect(() => store.vote(code, { optionIndex: 1.5, voterId: 'v1' })).toThrowError(
      expect.objectContaining({ code: 'opcao_invalida' }),
    )
  })

  it('rejeita voterId ausente', () => {
    expect(() => store.vote(code, { optionIndex: 1, voterId: '' })).toThrowError(
      expect.objectContaining({ code: 'voter_id_ausente', status: 400 }),
    )
  })

  it('rejeita voto quando a rodada foi encerrada por outra', () => {
    store.openRound(code, token, { questionKey: 'q2', optionCount: 4 })
    store.vote(code, { optionIndex: 0, voterId: 'v1' })
    const sala = store.getRoom(code)
    expect(sala.rounds.get('q1')?.counts).toEqual([0, 0, 0, 0])
    expect(sala.rounds.get('q2')?.counts).toEqual([1, 0, 0, 0])
  })

  it('rejeita voto em sala sem rodada aberta', () => {
    const outra = store.createRoom({})
    expect(() =>
      store.vote(outra.code, { optionIndex: 0, voterId: 'v1' }),
    ).toThrowError(expect.objectContaining({ code: 'sem_rodada_aberta', status: 409 }))
  })

  it('rejeita voto em sala inexistente', () => {
    expect(() => store.vote('ZZZZZZ', { optionIndex: 0, voterId: 'v1' })).toThrowError(
      expect.objectContaining({ code: 'sala_inexistente', status: 404 }),
    )
  })

  it('não deixa contador negativo ao trocar voto repetidamente', () => {
    for (let i = 0; i < 10; i += 1) {
      store.vote(code, { optionIndex: i % 4, voterId: 'v1' })
    }
    const round = store.vote(code, { optionIndex: 0, voterId: 'v1' })
    expect(round.counts.every((c) => c >= 0)).toBe(true)
    expect(round.counts.reduce((a, b) => a + b, 0)).toBe(1)
  })
})
