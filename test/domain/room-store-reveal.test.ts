import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RoomStore } from '../../src/domain/room-store.js'
import type { Archive, ArchivedRound } from '../../src/persistence/archive.js'

function arquivoFalso() {
  const salvas: ArchivedRound[] = []
  const archive: Archive = {
    async save(round) {
      salvas.push(round)
    },
  }
  return { archive, salvas }
}

describe('RoomStore, revelação', () => {
  let store: RoomStore
  let code: string
  let token: string
  let salvas: ArchivedRound[]

  beforeEach(() => {
    const falso = arquivoFalso()
    salvas = falso.salvas
    store = new RoomStore({
      now: () => new Date('2026-08-04T19:00:00Z'),
      archive: falso.archive,
    })
    const sala = store.createRoom({ label: 'MWE 3SI' })
    code = sala.code
    token = sala.hostToken
  })

  it('revela a rodada e devolve a distribuição', () => {
    const { round } = store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    store.vote(code, { optionIndex: 1, voterId: 'v1' })
    store.vote(code, { optionIndex: 1, voterId: 'v2' })
    store.vote(code, { optionIndex: 3, voterId: 'v3' })

    const revelada = store.reveal(round.id, token)
    expect(revelada.status).toBe('revelada')
    expect(revelada.counts).toEqual([0, 2, 0, 1])
    expect(revelada.closedAt).not.toBeNull()
  })

  it('rejeita voto depois de revelada', () => {
    const { round } = store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    store.reveal(round.id, token)
    expect(() => store.vote(code, { optionIndex: 0, voterId: 'v9' })).toThrowError(
      expect.objectContaining({ code: 'sem_rodada_aberta' }),
    )
  })

  it('reabrir uma questionKey revelada não aceita votos novos', () => {
    const { round } = store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    store.vote(code, { optionIndex: 0, voterId: 'v1' })
    store.reveal(round.id, token)

    const retomada = store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    expect(retomada.created).toBe(false)
    expect(retomada.round.status).toBe('revelada')
    expect(() => store.vote(code, { optionIndex: 1, voterId: 'v2' })).toThrowError(
      expect.objectContaining({ code: 'sem_rodada_aberta' }),
    )
  })

  it('revela rodada que estava encerrada', () => {
    const primeira = store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    store.vote(code, { optionIndex: 2, voterId: 'v1' })
    store.openRound(code, token, { questionKey: 'q2', optionCount: 4 })

    const revelada = store.reveal(primeira.round.id, token)
    expect(revelada.status).toBe('revelada')
    expect(revelada.counts).toEqual([0, 0, 1, 0])
  })

  it('revelar é idempotente e arquiva uma única vez', async () => {
    const { round } = store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    store.vote(code, { optionIndex: 0, voterId: 'v1' })
    const primeira = store.reveal(round.id, token)
    const segunda = store.reveal(round.id, token)
    expect(segunda.counts).toEqual(primeira.counts)
    await vi.waitFor(() => expect(salvas).toHaveLength(1))
  })

  it('arquiva com o agregado correto', async () => {
    const { round } = store.openRound(code, token, { questionKey: 'q1', optionCount: 3 })
    store.vote(code, { optionIndex: 0, voterId: 'v1' })
    store.vote(code, { optionIndex: 2, voterId: 'v2' })
    store.reveal(round.id, token)
    await vi.waitFor(() => expect(salvas).toHaveLength(1))

    expect(salvas[0]).toMatchObject({
      roomCode: code,
      roomLabel: 'MWE 3SI',
      questionKey: 'q1',
      optionCount: 3,
      counts: [1, 0, 1],
      total: 2,
    })
  })

  it('não arquiva rodada encerrada que nunca foi revelada', async () => {
    store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    store.vote(code, { optionIndex: 0, voterId: 'v1' })
    store.openRound(code, token, { questionKey: 'q2', optionCount: 4 })
    await new Promise((r) => setTimeout(r, 10))
    expect(salvas).toHaveLength(0)
  })

  it('falha de arquivamento não propaga para quem revelou', () => {
    const erros: unknown[] = []
    const quebrado: Archive = {
      async save() {
        throw new Error('postgres fora')
      },
    }
    const outro = new RoomStore({ archive: quebrado, onArchiveError: (e) => erros.push(e) })
    const sala = outro.createRoom({})
    const { round } = outro.openRound(sala.code, sala.hostToken, {
      questionKey: 'q1',
      optionCount: 2,
    })
    expect(() => outro.reveal(round.id, sala.hostToken)).not.toThrow()
  })

  it('falha sincrona de arquivamento tambem nao propaga para quem revelou', async () => {
    const erros: unknown[] = []
    const quebradoSincrono: Archive = {
      // Sem async: o throw acontece antes de qualquer promise existir.
      save(): Promise<void> {
        throw new Error('disco cheio')
      },
    }
    const outro = new RoomStore({
      archive: quebradoSincrono,
      onArchiveError: (e) => erros.push(e),
    })
    const sala = outro.createRoom({})
    const { round } = outro.openRound(sala.code, sala.hostToken, {
      questionKey: 'q1',
      optionCount: 2,
    })
    outro.vote(sala.code, { optionIndex: 1, voterId: 'v1' })

    let revelada: ReturnType<typeof outro.reveal> | undefined
    expect(() => {
      revelada = outro.reveal(round.id, sala.hostToken)
    }).not.toThrow()

    expect(revelada?.status).toBe('revelada')
    expect(revelada?.counts).toEqual([0, 1])
    await vi.waitFor(() => expect(erros).toHaveLength(1))
  })

  it('rejeita revelação com token errado', () => {
    const { round } = store.openRound(code, token, { questionKey: 'q1', optionCount: 4 })
    expect(() => store.reveal(round.id, 'errado')).toThrowError(
      expect.objectContaining({ code: 'token_invalido', status: 403 }),
    )
  })

  it('rejeita revelação de rodada inexistente', () => {
    expect(() => store.reveal('nao-existe', token)).toThrowError(
      expect.objectContaining({ code: 'rodada_inexistente', status: 404 }),
    )
  })
})

describe('RoomStore, expiração', () => {
  it('sweep remove salas expiradas e devolve a quantidade', () => {
    let agora = new Date('2026-08-04T19:00:00Z')
    const store = new RoomStore({ now: () => agora })
    const curta = store.createRoom({ ttlHours: 1 })
    const longa = store.createRoom({ ttlHours: 24 })

    agora = new Date('2026-08-04T21:00:00Z')
    expect(store.sweep()).toBe(1)
    expect(() => store.getRoom(curta.code)).toThrowError(
      expect.objectContaining({ code: 'sala_inexistente' }),
    )
    expect(store.getRoom(longa.code).code).toBe(longa.code)
  })

  it('rodada de sala expirada some do índice por id', () => {
    let agora = new Date('2026-08-04T19:00:00Z')
    const store = new RoomStore({ now: () => agora })
    const sala = store.createRoom({ ttlHours: 1 })
    const { round } = store.openRound(sala.code, sala.hostToken, {
      questionKey: 'q1',
      optionCount: 4,
    })

    agora = new Date('2026-08-04T21:00:00Z')
    store.sweep()
    expect(() => store.findRound(round.id)).toThrowError(
      expect.objectContaining({ code: 'rodada_inexistente' }),
    )
  })
})
