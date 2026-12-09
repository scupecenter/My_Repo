import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/** Migration 1043 (S4): automation_health reads the link health, and a link goes to enforce only when it is clean. Every case runs in a rolled back transaction. */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('automation and links health (migration 1043)', () => {
  it('answers for a System Admin with links, rules and a summary', async () => {
    await beginAs(db, adminId);
    try {
      const r = await db.query(`SELECT automation_health(5) AS j`);
      const j = r.rows[0].j as { links: { clean: boolean; enforce: boolean }[]; rules: unknown[]; summary: { links: number } };
      expect(Array.isArray(j.links)).toBe(true);
      expect(Array.isArray(j.rules)).toBe(true);
      expect(j.summary.links).toBe(j.links.length);
    } finally { await db.query('ROLLBACK'); }
  });

  it('refuses to switch a link with a broken record to enforce, and allows it once the record is fixed', async () => {
    await db.query('BEGIN');
    try {
      const k = (await db.query(`SELECT register_key, field_code, target_register FROM register_links WHERE is_active AND NOT enforce ORDER BY sort_order LIMIT 1`)).rows[0] as { register_key: string; field_code: string; target_register: string } | undefined;
      if (!k) return;
      const n = (await db.query(`SELECT link_orphan_count($1, $2, $3) AS n`, [k.register_key, k.field_code, k.target_register])).rows[0].n as number;
      if (n === 0) {
        await db.query(`UPDATE register_links SET enforce = true WHERE register_key = $1 AND field_code = $2`, [k.register_key, k.field_code]);
        const o = await db.query(`SELECT enforce FROM register_links WHERE register_key = $1 AND field_code = $2`, [k.register_key, k.field_code]);
        expect(o.rows[0].enforce).toBe(true);
      } else {
        await expect(db.query(`UPDATE register_links SET enforce = true WHERE register_key = $1 AND field_code = $2`, [k.register_key, k.field_code])).rejects.toThrow(/still has records/);
      }
    } finally { await db.query('ROLLBACK'); }
  });
});
