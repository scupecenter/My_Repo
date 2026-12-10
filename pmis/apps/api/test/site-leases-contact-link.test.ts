import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 4090: after the contacts merge (1095), the Site Leases stakeholder link points at Site Contacts, never at the hidden Stakeholder Directory. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('site leases contact link', () => {
  it('site_leases.stakeholder_id targets site_contacts when the merge is in, with enforce off', async () => {
    const r = await db.query(`SELECT l.target_register, l.enforce, EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = l.target_register) AS target_ok
      FROM register_links l WHERE l.register_key = 'site_leases' AND l.field_code = 'stakeholder_id'`);
    for (const x of r.rows) {
      expect(x.target_register).toBe('site_contacts');
      expect(x.target_ok).toBe(true);
      expect(x.enforce).toBe(false);
    }
  });
  it('no register link still targets the hidden stakeholder_directory', async () => {
    const r = await db.query(`SELECT count(*)::int AS n FROM register_links l
      JOIN register_definitions d ON d.register_key = l.target_register AND d.enabled = false
      WHERE l.target_register = 'stakeholder_directory'`);
    expect(r.rows[0].n).toBe(0);
  });
});
