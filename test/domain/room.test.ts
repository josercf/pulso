import { describe, expect, it } from 'vitest'
import { DomainError } from '../../src/domain/errors.js'
import { type Round, toPublicRound } from '../../src/domain/room.js'

function rodada(overrides: Partial<Round> = {}): Round {
  const voters = new Map<string, number>()
  const distribuicao = [3, 27, 4, 1]
  let n = 0
  distribuicao.forEach((quantidade, indice) => {
    for (let i = 0; i < quantidade; i += 1) voters.set(`v${n++}`, indice)
  })
  return {
    id: 'r1',
    roomCode: 'X7K2QP',
    questionKey: 'aula01-quiz1',
    optionCount: 4,
    status: 'aberta',
    counts: [...distribuicao],
    voters,
    openedAt: new Date('2026-08-04T22:00:00Z'),
    closedAt: null,
    ...overrides,
  }
}

describe('toPublicRound', () => {
  it('nao expoe a distribuicao enquanto a rodada esta aberta', () => {
    const publico = toPublicRound(rodada({ status: 'aberta' }))
    expect(publico.counts).toBeNull()
    expect(publico.total).toBeNull()
    expect(publico.recebidos).toBe(35)
  })

  it('nao expoe a distribuicao quando a rodada esta encerrada', () => {
    const publico = toPublicRound(rodada({ status: 'encerrada' }))
    expect(publico.counts).toBeNull()
    expect(publico.total).toBeNull()
  })

  it('expoe a distribuicao quando a rodada esta revelada', () => {
    const publico = toPublicRound(rodada({ status: 'revelada' }))
    expect(publico.counts).toEqual([3, 27, 4, 1])
    expect(publico.total).toBe(35)
  })

  it('nao devolve o vetor interno de contadores', () => {
    const original = rodada({ status: 'revelada' })
    const publico = toPublicRound(original)
    publico.counts?.push(999)
    expect(original.counts).toHaveLength(4)
  })

  it('serializado em JSON, a rodada aberta nao contem nenhum contador por alternativa', () => {
    const json = JSON.stringify(toPublicRound(rodada({ status: 'aberta' })))
    expect(json).not.toContain('27')
  })
})

describe('DomainError', () => {
  it('carrega codigo e status http', () => {
    const erro = new DomainError('sala_inexistente', 404, 'sala nao encontrada')
    expect(erro.code).toBe('sala_inexistente')
    expect(erro.status).toBe(404)
    expect(erro).toBeInstanceOf(Error)
  })
})
