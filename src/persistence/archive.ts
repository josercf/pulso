export interface ArchivedRound {
  id: string
  roomCode: string
  roomLabel: string | null
  questionKey: string
  optionCount: number
  counts: number[]
  total: number
  openedAt: Date
  revealedAt: Date
}

export interface Archive {
  save(round: ArchivedRound): Promise<void>
  close?(): Promise<void>
}

/** Usado quando DATABASE_URL não está definida, e em todos os testes. */
export const nullArchive: Archive = {
  async save() {
    /* nada a fazer */
  },
}
