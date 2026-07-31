import pg from 'pg'
import type { Archive, ArchivedRound } from './archive.js'

export interface PoolLike {
  query(sql: string, valores?: unknown[]): Promise<unknown>
  end(): Promise<void>
}

export const MIGRACAO_SQL = `
create schema if not exists voting;

create table if not exists voting.rounds (
  id            uuid primary key,
  room_code     text        not null,
  room_label    text,
  question_key  text        not null,
  option_count  smallint    not null,
  counts        integer[]   not null,
  total         integer     not null,
  opened_at     timestamptz not null,
  revealed_at   timestamptz not null
);

create index if not exists rounds_question_key_idx on voting.rounds (question_key);
`.trim()

const INSERT_SQL = `
insert into voting.rounds
  (id, room_code, room_label, question_key, option_count, counts, total, opened_at, revealed_at)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
on conflict (id) do nothing
`.trim()

export async function createPostgresArchive(
  databaseUrl: string,
  deps: { pool?: PoolLike } = {},
): Promise<Archive> {
  const poolInjetado = deps.pool !== undefined
  const pool: PoolLike =
    deps.pool ?? (new pg.Pool({ connectionString: databaseUrl, max: 4 }) as PoolLike)

  try {
    await pool.query(MIGRACAO_SQL)
  } catch (erro) {
    // Fechar apenas o pool que criamos, não o injetado.
    if (!poolInjetado) {
      await pool.end()
    }
    throw erro
  }

  return {
    async save(round: ArchivedRound): Promise<void> {
      await pool.query(INSERT_SQL, [
        round.id,
        round.roomCode,
        round.roomLabel,
        round.questionKey,
        round.optionCount,
        round.counts,
        round.total,
        round.openedAt,
        round.revealedAt,
      ])
    },
    async close(): Promise<void> {
      await pool.end()
    },
  }
}
