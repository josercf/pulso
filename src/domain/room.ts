export type RoundStatus = 'aberta' | 'encerrada' | 'revelada'

export interface Round {
  id: string
  roomCode: string
  questionKey: string
  optionCount: number
  status: RoundStatus
  /** Contadores por alternativa. Nunca sai daqui sem passar por toPublicRound. */
  counts: number[]
  /** voterId para o índice votado. Permite trocar o voto sem inflar o total. */
  voters: Map<string, number>
  openedAt: Date
  closedAt: Date | null
}

export interface Room {
  code: string
  hostToken: string
  label: string | null
  createdAt: Date
  expiresAt: Date
  /** Rodadas indexadas por questionKey. A questionKey identifica a rodada na sala. */
  rounds: Map<string, Round>
  openRoundKey: string | null
}

export interface PublicRound {
  roundId: string
  questionKey: string
  optionCount: number
  status: RoundStatus
  recebidos: number
  counts: number[] | null
  total: number | null
}

export const MIN_OPTION_COUNT = 2
export const MAX_OPTION_COUNT = 8

/**
 * Única porta de saída do estado de uma rodada.
 * A distribuição por alternativa só aparece depois da revelação, para não
 * ancorar quem ainda vai votar.
 */
export function toPublicRound(round: Round): PublicRound {
  const revelada = round.status === 'revelada'
  const recebidos = round.voters.size
  return {
    roundId: round.id,
    questionKey: round.questionKey,
    optionCount: round.optionCount,
    status: round.status,
    recebidos,
    counts: revelada ? [...round.counts] : null,
    total: revelada ? recebidos : null,
  }
}
