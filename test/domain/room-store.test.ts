import { beforeEach, describe, expect, it } from 'vitest'
import { DomainError } from '../../src/domain/errors.js'
import { RoomStore } from '../../src/domain/room-store.js'

describe('RoomStore, salas', () => {
  let store: RoomStore
  let agora: Date

  beforeEach(() => {
    agora = new Date('2026-08-04T19:00:00Z')
    store = new RoomStore({ now: () => agora })
  })

  it('cria sala com código, token e expiração padrão de 12 horas', () => {
    const sala = store.createRoom({ label: 'MWE 3SI' })
    expect(sala.code).toHaveLength(6)
    expect(sala.hostToken).toHaveLength(32)
    expect(sala.label).toBe('MWE 3SI')
    expect(sala.expiresAt.toISOString()).toBe('2026-08-05T07:00:00.000Z')
  })

  it('respeita ttlHours informado na criação', () => {
    const sala = store.createRoom({ ttlHours: 2 })
    expect(sala.expiresAt.toISOString()).toBe('2026-08-04T21:00:00.000Z')
  })

  it('recupera sala pelo código', () => {
    const sala = store.createRoom({})
    expect(store.getRoom(sala.code).code).toBe(sala.code)
  })

  it('rejeita sala inexistente', () => {
    expect(() => store.getRoom('ZZZZZZ')).toThrowError(
      expect.objectContaining({ code: 'sala_inexistente', status: 404 }),
    )
  })

  it('trata sala expirada como inexistente', () => {
    const sala = store.createRoom({ ttlHours: 1 })
    agora = new Date('2026-08-04T20:00:01Z')
    expect(() => store.getRoom(sala.code)).toThrowError(DomainError)
  })

  it('valida o token de host', () => {
    const sala = store.createRoom({})
    expect(store.assertHost(sala.code, sala.hostToken).code).toBe(sala.code)
    expect(() => store.assertHost(sala.code, 'errado')).toThrowError(
      expect.objectContaining({ code: 'token_invalido', status: 403 }),
    )
  })
})

describe('RoomStore, ciclo de vida da rodada', () => {
  let store: RoomStore
  let code: string
  let token: string

  beforeEach(() => {
    store = new RoomStore({ now: () => new Date('2026-08-04T19:00:00Z') })
    const sala = store.createRoom({})
    code = sala.code
    token = sala.hostToken
  })

  it('abre rodada nova com contadores zerados', () => {
    const { round, created } = store.openRound(code, token, {
      questionKey: 'aula01-quiz1',
      optionCount: 4,
    })
    expect(created).toBe(true)
    expect(round.status).toBe('aberta')
    expect(round.counts).toEqual([0, 0, 0, 0])
    expect(round.voters.size).toBe(0)
  })

  it('abrir a mesma questionKey devolve a mesma rodada, sem zerar', () => {
    const primeira = store.openRound(code, token, {
      questionKey: 'aula01-quiz1',
      optionCount: 4,
    })
    store.vote(code, { optionIndex: 1, voterId: 'v1' })

    const segunda = store.openRound(code, token, {
      questionKey: 'aula01-quiz1',
      optionCount: 4,
    })
    expect(segunda.created).toBe(false)
    expect(segunda.round.id).toBe(primeira.round.id)
    expect(segunda.round.voters.size).toBe(1)
  })

  it('abrir outra questionKey encerra a rodada anterior', () => {
    const primeira = store.openRound(code, token, {
      questionKey: 'aula01-quiz1',
      optionCount: 4,
    })
    store.openRound(code, token, { questionKey: 'aula01-quiz2', optionCount: 4 })
    expect(primeira.round.status).toBe('encerrada')
    expect(primeira.round.closedAt).not.toBeNull()
  })

  it('voltar a uma questionKey encerrada reabre a rodada com os votos preservados', () => {
    store.openRound(code, token, { questionKey: 'aula01-quiz1', optionCount: 4 })
    store.vote(code, { optionIndex: 1, voterId: 'v1' })
    store.vote(code, { optionIndex: 2, voterId: 'v2' })
    store.openRound(code, token, { questionKey: 'aula01-quiz2', optionCount: 4 })

    const retomada = store.openRound(code, token, {
      questionKey: 'aula01-quiz1',
      optionCount: 4,
    })
    expect(retomada.created).toBe(false)
    expect(retomada.round.status).toBe('aberta')
    expect(retomada.round.voters.size).toBe(2)
    expect(retomada.round.counts).toEqual([0, 1, 1, 0])
  })

  it('mantém no máximo uma rodada aberta por sala', () => {
    store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    store.openRound(code, token, { questionKey: 'q2', optionCount: 4 })
    store.openRound(code, token, { questionKey: 'q3', optionCount: 4 })
    const sala = store.getRoom(code)
    const abertas = [...sala.rounds.values()].filter((r) => r.status === 'aberta')
    expect(abertas).toHaveLength(1)
    expect(abertas[0]?.questionKey).toBe('q3')
  })

  it('rejeita optionCount fora da faixa', () => {
    expect(() =>
      store.openRound(code, token, { questionKey: 'q1', optionCount: 1 }),
    ).toThrowError(expect.objectContaining({ code: 'option_count_invalido' }))
    expect(() =>
      store.openRound(code, token, { questionKey: 'q1', optionCount: 9 }),
    ).toThrowError(expect.objectContaining({ code: 'option_count_invalido' }))
  })

  it('rejeita reabrir questionKey com outro número de alternativas', () => {
    store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    expect(() =>
      store.openRound(code, token, { questionKey: 'q1', optionCount: 5 }),
    ).toThrowError(expect.objectContaining({ code: 'option_count_divergente' }))
  })

  it('rejeita questionKey vazia', () => {
    expect(() =>
      store.openRound(code, token, { questionKey: '  ', optionCount: 4 }),
    ).toThrowError(expect.objectContaining({ code: 'question_key_invalida' }))
  })

  it('rejeita abertura com token errado', () => {
    expect(() =>
      store.openRound(code, 'errado', { questionKey: 'q1', optionCount: 4 }),
    ).toThrowError(expect.objectContaining({ code: 'token_invalido' }))
  })

  it('encontra rodada pelo id', () => {
    const { round } = store.openRound(code, token, {
      questionKey: 'q1',
      optionCount: 4,
    })
    const achada = store.findRound(round.id)
    expect(achada.round.id).toBe(round.id)
    expect(achada.room.code).toBe(code)
  })

  it('rejeita busca por id inexistente', () => {
    expect(() => store.findRound('nao-existe')).toThrowError(
      expect.objectContaining({ code: 'rodada_inexistente', status: 404 }),
    )
  })
})
