import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 2783 (settings review item 24): the settings bundle, export and import between environments. The denylist
 * (security.*, require_mfa, login.*, session.*) is never exported, imported or echoed; the diff validates the bundle and
 * classifies each key unchanged/changed/added/excluded; the import needs a System Admin without delegation, a reason and an
 * explicit confirm, writes through the audited door and writes one audit row per key. Everything runs in one transaction, so a
 * bad bundle changes nothing.
 */
let db: PgClient;
let adminId: string;
let userId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db)).id;
});
afterAll(async () => {
  await db.end();
});

const bundle = (entries: [string, unknown][]) =>
  JSON.stringify({ kind: 'pmis-settings-bundle', version: 1, exported_at: '2026-12-03T00:00:00Z', settings: entries.map(([key, value]) => ({ key, value })) });

describe('settings transfer (2783)', () => {
  it('holds the denylist in one place', async () => {
    const t = async (k: string) => (await db.query('SELECT settings_transfer_excluded($1) AS x', [k])).rows[0]!.x as boolean;
    expect(await t('security.locks')).toBe(true);
    expect(await t('require_mfa')).toBe(true);
    expect(await t('login.attempts')).toBe(true);
    expect(await t('session.timeout')).toBe(true);
    expect(await t('finance.budgets')).toBe(false);
  });

  it('exports without the excluded keys, imports with confirm and reason, and audits each write', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const exp = (await db.query('SELECT settings_transfer_export_json() AS j')).rows[0]!.j as { kind: string; settings: { key: string }[] };
    expect(exp.kind).toBe('pmis-settings-bundle');
    expect(exp.settings.some((s) => s.key.startsWith('security.') || s.key === 'require_mfa' || s.key.startsWith('login.') || s.key.startsWith('session.'))).toBe(false);
    await fails(() => db.query('SELECT settings_transfer_preview_json($1::jsonb) AS j', ['{}']), /validation/i);
    await fails(() => db.query('SELECT admin_import_settings($1::jsonb, $2, $3) AS j', [bundle([['transfer_probe', { a: 1 }]]), null, true]), /reason/i);
    await fails(() => db.query('SELECT admin_import_settings($1::jsonb, $2, $3) AS j', [bundle([['transfer_probe', { a: 1 }]]), 'move the tuning', false]), /confirm/i);
    const imp = (await db.query('SELECT admin_import_settings($1::jsonb, $2, $3) AS j', [bundle([['transfer_probe', { a: 1 }], ['security.locks', { x: 1 }]]), 'move the tuning', true])).rows[0]!.j as { items: { key: string; status: string; before?: unknown }[] };
    const byKey = Object.fromEntries(imp.items.map((i) => [i.key, i]));
    expect(byKey['transfer_probe']!.status).toBe('added');
    expect(byKey['security.locks']!.status).toBe('excluded');
    expect(byKey['security.locks']!.before).toBeUndefined();
    const written = await db.query(`SELECT value FROM settings WHERE key = 'transfer_probe'`);
    expect(written.rows[0]!.value).toEqual({ a: 1 });
    const notWritten = await db.query(`SELECT count(*)::int AS n FROM settings WHERE key = 'security.locks' AND value = '{"x": 1}'::jsonb`);
    expect(notWritten.rows[0]!.n).toBe(0);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'settings_transfer_import' AND entity_id = 'transfer_probe'`);
    expect(audit.rows[0]!.n).toBe(1);
    await db.query('ROLLBACK');
  });

  it('refuses a user who is not a System Admin', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId);
    await db.query('SAVEPOINT s');
    await expect(db.query('SELECT settings_transfer_export_json() AS j')).rejects.toThrow();
    await db.query('ROLLBACK TO s');
    await db.query('ROLLBACK');
  });
});
