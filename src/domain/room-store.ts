import { randomUUID } from 'node:crypto'
import { generateHostToken, generateRoomCode } from './code.js'
import { erros } from './errors.js'
import {
  MAX_OPTION_COUNT,
  MIN_OPTION_COUNT,
  type Room,
  type Round,
} from './room.js'
import { type Archive, nullArchive } from '../persistence/archive.js'

export interface RoomStoreOptions {
  /** Injetável para testar TTL sem relógio real. */
  now?: () => Date
  defaultTtlHours?: number
  archive?: Archive
  onArchiveError?: (erro: unknown) => void
}

export interface OpenRoundInput {
  questionKey: string
  optionCount: number
}

export interface OpenRoundResult {
  round: Round
  created: boolean
}

export interface VoteInput {
  optionIndex: number
  voterId: string
}

export class RoomStore {
  private readonly rooms = new Map<string, Room>()
  /** roundId para o código da sala, para resolver rodada sem varrer tudo. */
  private readonly roundIndex = new Map<string, string>()
  private readonly now: () => Date
  private readonly defaultTtlHours: number
  private readonly archive: Archive
  private readonly onArchiveError: (erro: unknown) => void

  constructor(options: RoomStoreOptions = {}) {
    this.now = options.now ?? (() => new Date())
    this.defaultTtlHours = options.defaultTtlHours ?? 12
    this.archive = options.archive ?? nullArchive
    this.onArchiveError = options.onArchiveError ?? (() => {})
  }

  createRoom(input: { label?: string | null; ttlHours?: number }): Room {
    const criadaEm = this.now()
    const ttl = input.ttlHours ?? this.defaultTtlHours
    let code = generateRoomCode()
    while (this.rooms.has(code)) code = generateRoomCode()

    const sala: Room = {
      code,
      hostToken: generateHostToken(),
      label: input.label ?? null,
      createdAt: criadaEm,
      expiresAt: new Date(criadaEm.getTime() + ttl * 60 * 60 * 1000),
      rounds: new Map(),
      openRoundKey: null,
    }
    this.rooms.set(code, sala)
    return sala
  }

  getRoom(code: string): Room {
    const sala = this.rooms.get(code)
    if (!sala) throw erros.salaInexistente()
    if (sala.expiresAt.getTime() <= this.now().getTime()) {
      this.dropRoom(sala)
      throw erros.salaInexistente()
    }
    return sala
  }

  assertHost(code: string, token: string | undefined): Room {
    const sala = this.getRoom(code)
    if (!token || token !== sala.hostToken) throw erros.tokenInvalido()
    return sala
  }

  openRound(
    code: string,
    token: string | undefined,
    input: OpenRoundInput,
  ): OpenRoundResult {
    const sala = this.assertHost(code, token)
    const questionKey = input.questionKey?.trim()
    if (!questionKey) throw erros.questionKeyInvalida()
    if (
      !Number.isInteger(input.optionCount) ||
      input.optionCount < MIN_OPTION_COUNT ||
      input.optionCount > MAX_OPTION_COUNT
    ) {
      throw erros.optionCountInvalido()
    }

    const existente = sala.rounds.get(questionKey)
    if (existente && existente.optionCount !== input.optionCount) {
      throw erros.optionCountDivergente()
    }

    this.closeOpenRound(sala, questionKey)

    if (existente) {
      // Rodada revelada é terminal: volta como está, sem aceitar voto novo.
      if (existente.status === 'encerrada') {
        existente.status = 'aberta'
        existente.closedAt = null
        sala.openRoundKey = questionKey
      } else if (existente.status === 'aberta') {
        sala.openRoundKey = questionKey
      }
      return { round: existente, created: false }
    }

    const round: Round = {
      id: randomUUID(),
      roomCode: sala.code,
      questionKey,
      optionCount: input.optionCount,
      status: 'aberta',
      counts: new Array<number>(input.optionCount).fill(0),
      voters: new Map(),
      openedAt: this.now(),
      closedAt: null,
    }
    sala.rounds.set(questionKey, round)
    sala.openRoundKey = questionKey
    this.roundIndex.set(round.id, sala.code)
    return { round, created: true }
  }

  findRound(roundId: string): { room: Room; round: Round } {
    const code = this.roundIndex.get(roundId)
    if (!code) throw erros.rodadaInexistente()
    let room: Room
    try {
      room = this.getRoom(code)
    } catch {
      throw erros.rodadaInexistente()
    }
    const round = [...room.rounds.values()].find((r) => r.id === roundId)
    if (!round) throw erros.rodadaInexistente()
    return { room, round }
  }

  vote(code: string, input: VoteInput): Round {
    const sala = this.getRoom(code)
    if (!input.voterId || input.voterId.trim() === '') throw erros.voterIdAusente()

    const questionKey = sala.openRoundKey
    if (!questionKey) throw erros.semRodadaAberta()
    const round = sala.rounds.get(questionKey)
    if (!round || round.status !== 'aberta') throw erros.semRodadaAberta()

    if (
      !Number.isInteger(input.optionIndex) ||
      input.optionIndex < 0 ||
      input.optionIndex >= round.optionCount
    ) {
      throw erros.opcaoInvalida()
    }

    const anterior = round.voters.get(input.voterId)
    if (anterior !== undefined) {
      round.counts[anterior] = Math.max(0, (round.counts[anterior] ?? 0) - 1)
    }
    round.counts[input.optionIndex] = (round.counts[input.optionIndex] ?? 0) + 1
    round.voters.set(input.voterId, input.optionIndex)
    return round
  }

  reveal(roundId: string, token: string | undefined): Round {
    const { room, round } = this.findRound(roundId)
    if (!token || token !== room.hostToken) throw erros.tokenInvalido()

    if (round.status === 'revelada') return round

    round.status = 'revelada'
    round.closedAt = this.now()
    if (room.openRoundKey === round.questionKey) room.openRoundKey = null

    // Capturado antes do closure: dentro do then() o campo volta a ser
    // Date | null aos olhos do compilador, porque é mutável por fora.
    const revealedAt = round.closedAt

    // Arquivamento nunca bloqueia nem derruba a revelação.
    // Promise.resolve().then(...) garante que mesmo um throw síncrono dentro
    // de save() vire uma rejeição capturada pelo catch, e não um throw direto.
    void Promise.resolve()
      .then(() =>
        this.archive.save({
          id: round.id,
          roomCode: room.code,
          roomLabel: room.label,
          questionKey: round.questionKey,
          optionCount: round.optionCount,
          counts: [...round.counts],
          total: round.voters.size,
          openedAt: round.openedAt,
          revealedAt,
        }),
      )
      .catch((erro: unknown) => this.onArchiveError(erro))

    return round
  }

  size(): number {
    return this.rooms.size
  }

  sweep(): number {
    const agora = this.now().getTime()
    let removidas = 0
    for (const sala of [...this.rooms.values()]) {
      if (sala.expiresAt.getTime() <= agora) {
        this.dropRoom(sala)
        removidas += 1
      }
    }
    return removidas
  }

  private closeOpenRound(sala: Room, exceto: string): void {
    const abertaKey = sala.openRoundKey
    if (!abertaKey || abertaKey === exceto) return
    const aberta = sala.rounds.get(abertaKey)
    if (aberta && aberta.status === 'aberta') {
      aberta.status = 'encerrada'
      aberta.closedAt = this.now()
    }
    sala.openRoundKey = null
  }

  private dropRoom(sala: Room): void {
    for (const round of sala.rounds.values()) this.roundIndex.delete(round.id)
    this.rooms.delete(sala.code)
  }
}
