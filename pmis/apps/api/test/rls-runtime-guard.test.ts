import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * S-13c: runtime twin of the static RLS guard (tools/check-rls.mjs).
 * The static check reads migrations; this one reads the migrated test database,
 * so a table created by a path the static parser cannot see still has to be
 * covered by row-level security or listed (with a reason) in tools/rls-allowlist.txt.
 */
const allowFile = join(__dirname, '../../../tools/rls-allowlist.txt');
/** Tooling tables that are not application data. */
const TOOLING = new Set(['_prisma_migrations']);
let db: PgClient;

function allowlisted(): Set<string> {
  const names = new Set<string>();
  for (const raw of readFileSync(allowFile, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    names.add((line.split(/\s+#/)[0] ?? '').trim().replace(/^public\./, ''));
  }
  return names;
}

beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('RLS coverage, runtime inventory (S-13c)', () => {
  it('every public table has row-level security on, or is allow-listed with a reason', async () => {
    const r = await db.query<{ relname: string; rls: boolean }>(
      `SELECT c.relname, c.relrowsecurity AS rls
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition`,
    );
    const allow = allowlisted();
    const uncovered = r.rows.filter((t) => !t.rls && !allow.has(t.relname) && !TOOLING.has(t.relname)).map((t) => t.relname);
    expect(uncovered, `tables without row-level security and without an allow-list reason: ${uncovered.join(', ')}`).toEqual([]);
  });

  it('every allow-list entry names a table that exists and has no row-level security', async () => {
    const r = await db.query<{ relname: string; rls: boolean }>(
      `SELECT c.relname, c.relrowsecurity AS rls
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`,
    );
    const byName = new Map(r.rows.map((t) => [t.relname, t.rls]));
    const stale = [...allowlisted()].filter((n) => !byName.has(n));
    const redundant = [...allowlisted()].filter((n) => byName.get(n) === true);
    expect(stale, `allow-list entries naming tables that do not exist: ${stale.join(', ')}`).toEqual([]);
    expect(redundant, `allow-listed tables that now have row-level security (remove the entry): ${redundant.join(', ')}`).toEqual([]);
  });
});
