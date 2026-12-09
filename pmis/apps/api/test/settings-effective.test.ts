/**
 * Migration 9153 / P-18 wiring (one central reader for every setting). The suite touches only its own keys (`p18w.*`) and the
 * locked key `security.p18w_probe`, and deletes them when it finishes.
 *
 * What it proves:
 *   - the migration and its mirror are identical, and the lock list names the security-guarding keys;
 *   - settings_effective returns exactly the global row when no scoped value exists, and the default when no layer holds the key;
 *   - a bare connection with no verified session gets exactly the global row (what it could read before), never a scoped layer;
 *   - with an explicit project and device (trusted code): device beats project beats global beats system; the system layer only fills a gap;
 *   - a user or device row for a locked key is refused (any writer), a system or project row for the same key is accepted, and the
 *     locked key ignores nothing it should read: the project layer still answers, the device layer never does;
 *   - a forged session value (app.device_id, app.project) changes nothing: the project and the device are arguments, never session values;
 *   - the info call reports the layer the value came from and whether the key is locked.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

const KEY = 'p18w.effective.test';
const LOCKED = 'security.p18w_probe';
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9153_settings_effective', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9153_settings_effective.sql'), 'utf8');

describe('settings effective reader (P-18 wiring)', () => {
  let db: PgClient;

  beforeAll(async () => {
    db = await superDb();
  }, 300000);

  afterAll(async () => {
    await db.query(`DELETE FROM settings_scoped WHERE key IN ($1, $2)`, [KEY, LOCKED]);
    await db.query(`DELETE FROM settings WHERE key IN ($1, $2)`, [KEY, LOCKED]);
    await db.end();
  });

  /** The reader with an explicit project and device (trusted code). A session value is never read: see the forgery test. */
  const eff = async (ctx: { device?: string; project?: string }, key = KEY) =>
    (await db.query(`SELECT settings_effective_at($1, '"dflt"'::jsonb, $2, $3) AS v, settings_effective_info($1, $2, $3) AS i`, [key, ctx.project ?? null, ctx.device ?? null])).rows[0];

  it('the door rule: without a verified session (actor, signed job, signed context or migrator) the reader answers exactly the global row', () => {
    const fn = mig.slice(mig.indexOf('CREATE OR REPLACE FUNCTION settings_effective(p_key text'));
    expect(fn).toContain('app_actor() IS NULL');
    expect(fn).toContain("app_ctx_via() IS DISTINCT FROM 'job'");
    expect(fn).toContain('app_ctx() IS NULL');
    expect(fn).toContain('NOT public.app_ctx_legacy()');
    expect(fn).toContain('FROM public.settings');
  });

  it('the migration and its mirror are identical; the lock list names the security-guarding keys', async () => {
    expect(mig).toBe(mirror);
    const locked = ['security.signin_block', 'security.guest_access', 'security.api_tokens', 'security.passkeys', 'security.settings_roles', 'ui.training_mode', 'data_reset.settings', 'logs.retention', 'mail.retention_days', 'logs.audit.entity_modules', 'workflow.structural_freeze'];
    for (const k of locked) expect((await db.query(`SELECT settings_layer_locked($1) AS l`, [k])).rows[0].l, k).toBe(true);
    for (const k of ['ui.features', 'mail.notification_kinds', 'expiry.radar', 'finance.budgets']) expect((await db.query(`SELECT settings_layer_locked($1) AS l`, [k])).rows[0].l, k).toBe(false);
  });

  it('without a scoped value the reader returns the global row, and the default when nothing holds the key', async () => {
    let r = await eff({});
    expect(r.v).toBe('dflt');
    expect(r.i).toMatchObject({ found: false, scope: null, locked: false });
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, '"glob"'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [KEY]);
    r = await eff({});
    expect(r.v).toBe('glob');
    expect(r.i).toMatchObject({ found: true, scope: 'global' });
    r = await eff({ device: 'dev-unknown', project: 'NOPE' });
    expect(r.v).toBe('glob');
  });

  it('device beats project beats global beats system, and the system layer only fills a gap', async () => {
    await db.query(`INSERT INTO settings_scoped (key, scope, value) VALUES ($1, 'system', '"sys"'::jsonb) ON CONFLICT DO NOTHING`, [KEY]);
    await db.query(`INSERT INTO settings_scoped (key, scope, scope_project, value) VALUES ($1, 'project', 'PW1', '"proj"'::jsonb)`, [KEY]);
    await db.query(`INSERT INTO settings_scoped (key, scope, scope_device, value) VALUES ($1, 'device', 'dev-w1', '"dev"'::jsonb)`, [KEY]);
    expect((await eff({ device: 'dev-w1', project: 'PW1' })).i).toMatchObject({ value: 'dev', scope: 'device' });
    expect((await eff({ project: 'PW1' })).i).toMatchObject({ value: 'proj', scope: 'project' });
    expect((await eff({ device: 'dev-other' })).i).toMatchObject({ value: 'glob', scope: 'global' });
    await db.query(`DELETE FROM settings WHERE key = $1`, [KEY]);
    expect((await eff({})).i).toMatchObject({ value: 'sys', scope: 'system' });
  });

  it('a locked key refuses a user or device row, accepts system and project rows, and never reads the device layer', async () => {
    const uid = (await db.query(`SELECT id FROM users LIMIT 1`)).rows[0]?.id;
    await expect(db.query(`INSERT INTO settings_scoped (key, scope, scope_device, value) VALUES ($1, 'device', 'dev-w2', 'false'::jsonb)`, [LOCKED])).rejects.toThrow();
    if (uid) await expect(db.query(`INSERT INTO settings_scoped (key, scope, scope_user, value) VALUES ($1, 'user', $2, 'false'::jsonb)`, [LOCKED, uid])).rejects.toThrow();
    await db.query(`INSERT INTO settings_scoped (key, scope, value) VALUES ($1, 'system', 'true'::jsonb) ON CONFLICT DO NOTHING`, [LOCKED]);
    await db.query(`INSERT INTO settings_scoped (key, scope, scope_project, value) VALUES ($1, 'project', 'PW2', 'false'::jsonb)`, [LOCKED]);
    const r = await eff({ device: 'dev-w2', project: 'PW2' }, LOCKED);
    expect(r.i).toMatchObject({ value: false, scope: 'project', locked: true });
    expect((await eff({ device: 'dev-w2' }, LOCKED)).i).toMatchObject({ value: true, scope: 'system', locked: true });
  });

  it('an unsigned pmis_app session without an actor gets exactly the global row, never a scoped layer', async () => {
    const app = new PgClient({ connectionString: process.env.TEST_DATABASE_URL }); // connects as pmis_app, no signed context
    await app.connect();
    try {
      await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, '"glob"'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [KEY]);
      await db.query(`INSERT INTO settings_scoped (key, scope, value) VALUES ($1, 'system', '"sys-only"'::jsonb) ON CONFLICT DO NOTHING`, [KEY]);
      // the same answer as reading the settings table directly (pmis_app keeps SELECT on it): the global row, else the default
      expect((await app.query(`SELECT settings_effective($1, '"dflt"'::jsonb) AS v`, [KEY])).rows[0].v).toBe('glob');
      expect((await app.query(`SELECT settings_effective($1, '"dflt"'::jsonb) AS v`, ['p18w.never.set'])).rows[0].v).toBe('dflt');
      // a scoped value never leaks into a context-less read, even where no global row holds the key
      await db.query(`DELETE FROM settings WHERE key = $1`, [KEY]);
      expect((await app.query(`SELECT settings_effective($1, '"dflt"'::jsonb) AS v`, [KEY])).rows[0].v).toBe('dflt');
    } finally {
      await app.end();
    }
  });

  it('a forged session value changes nothing: the implicit reader answers with the global value', async () => {
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, '"glob"'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [KEY]);
    await db.query(`INSERT INTO settings_scoped (key, scope, scope_project, value) VALUES ($1, 'project', 'PF1', '"proj"'::jsonb) ON CONFLICT DO NOTHING`, [KEY]);
    await db.query(`INSERT INTO settings_scoped (key, scope, scope_device, value) VALUES ($1, 'device', 'dev-f1', '"dev"'::jsonb) ON CONFLICT DO NOTHING`, [KEY]);
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.device_id', 'dev-f1', true), set_config('app.project', 'PF1', true)`);
      expect((await db.query(`SELECT settings_effective($1, '"dflt"'::jsonb) AS v`, [KEY])).rows[0].v).toBe('glob');
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
