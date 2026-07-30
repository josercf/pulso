import { describe, expect, it, vi } from 'vitest'
import {
  MIGRACAO_SQL,
  createPostgresArchive,
} from '../../src/persistence/postgres-archive.js'

function poolFalso() {
  const chamadas: Array<{ sql: string; valores?: unknown[] }> = []
  return {
    chamadas,
    pool: {
      async query(sql: string, valores?: unknown[]) {
        chamadas.push({ sql, valores })
        return { rows: [] }
      },
      async end() {},
    },
  }
}

const rodada = {
  id: '11111111-1111-4111-8111-111111111111',
  roomCode: 'X7K2QP',
  roomLabel: 'MWE 3SI',
  questionKey: 'aula01-quiz1',
  optionCount: 4,
  counts: [3, 27, 4, 1],
  total: 35,
  openedAt: new Date('2026-08-04T22:00:00Z'),
  revealedAt: new Date('2026-08-04T22:01:00Z'),
}

describe('createPostgresArchive', () => {
  it('roda a migração idempotente na criação', async () => {
    const falso = poolFalso()
    await createPostgresArchive('postgres://x', { pool: falso.pool })
    expect(falso.chamadas[0]?.sql).toBe(MIGRACAO_SQL)
  })

  it('a migração usa apenas create if not exists', () => {
    expect(MIGRACAO_SQL).toContain('create schema if not exists voting')
    expect(MIGRACAO_SQL).toContain('create table if not exists voting.rounds')
    expect(MIGRACAO_SQL).not.toMatch(/drop\s/i)
  })

  it('grava uma linha com o agregado da rodada', async () => {
    const falso = poolFalso()
    const archive = await createPostgresArchive('postgres://x', { pool: falso.pool })
    await archive.save(rodada)

    const insert = falso.chamadas.at(-1)
    expect(insert?.sql).toContain('insert into voting.rounds')
    expect(insert?.valores).toEqual([
      rodada.id,
      'X7K2QP',
      'MWE 3SI',
      'aula01-quiz1',
      4,
      [3, 27, 4, 1],
      35,
      rodada.openedAt,
      rodada.revealedAt,
    ])
  })

  it('ignora conflito de chave primária, para revelação repetida não quebrar', async () => {
    const falso = poolFalso()
    const archive = await createPostgresArchive('postgres://x', { pool: falso.pool })
    await archive.save(rodada)
    expect(falso.chamadas.at(-1)?.sql).toContain('on conflict (id) do nothing')
  })

  it('propaga o erro de escrita para quem chamou decidir o que fazer', async () => {
    const pool = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(new Error('conexão recusada')),
      async end() {},
    }
    const archive = await createPostgresArchive('postgres://x', { pool })
    await expect(archive.save(rodada)).rejects.toThrow('conexão recusada')
  })

  it('não fecha pool injetado se migração falhar', async () => {
    const end = vi.fn()
    const pool = {
      query: vi
        .fn()
        .mockRejectedValueOnce(new Error('permissao negada')),
      end,
    }
    await expect(createPostgresArchive('postgres://x', { pool })).rejects.toThrow('permissao negada')
    expect(end).not.toHaveBeenCalled()
  })
})
