import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** LS-6 / 0.15.1093 (migration 1093): the workflow scope flags are a Settings-managed list. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('scope flags (LS-6)', () => {
  it('a caller without admin.settings view is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', '/settings/scope-flags')).status).toBe(403);
  });

  it('reads the eight seeded engine flags, edits a label, adds and hides a new flag, all audited with If-Match', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/settings/scope-flags');
    expect(r.status).toBe(200);
    expect(r.headers['etag']).toBeTruthy();
    const flags = r.body.flags as { code: string; label_en: string; is_system: boolean; expr_cols: string[]; is_active: boolean }[];
    expect(flags.filter((f) => f.is_system).map((f) => f.code).sort()).toEqual(['adaption_only', 'cw', 'grid_power', 'hub_terminal', 'optical_fiber', 'rfi', 'te', 'tower']);
    expect((r.body.site_columns as string[]).length).toBe(6);

    // an engine flag takes a new label only
    const rename = await api.call('put', '/settings/scope-flags', { reason: 'LS-6 test: rename a label', flags: [{ code: 'grid_power', label_en: 'Grid power supply' }] }, { 'if-match': r.headers['etag'] as string });
    expect(rename.status).toBe(200);
    const r2 = await api.call('get', '/settings/scope-flags');
    const tag = `zzls6${Date.now()}`.slice(0, 40);
    // add a new flag as an OR over two site columns
    const add = await api.call('put', '/settings/scope-flags', { reason: 'LS-6 test: add a flag', flags: [{ code: tag, label_en: 'LS6 Test Flag', expr_cols: ['scope_grid_power', 'scope_optical_fiber'] }] }, { 'if-match': r2.headers['etag'] as string });
    expect(add.status).toBe(200);
    const added = (add.body.flags as { code: string; expr_cols: string[]; is_system: boolean }[]).find((f) => f.code === tag);
    expect(added?.expr_cols).toEqual(['scope_grid_power', 'scope_optical_fiber']);
    expect(added?.is_system).toBe(false);
    // the door evaluates the new flag: on every site it agrees with the direct read of the two columns
    const eval1 = await db.query(`SELECT s.id, site_flag(s.id, $1) AS v, (s.scope_grid_power = 'yes' OR s.scope_optical_fiber = 'yes') AS direct FROM sites s LIMIT 20`, [tag]);
    expect(eval1.rows.length).toBeGreaterThan(0);
    for (const row of eval1.rows) expect(row.v).toBe(row.direct);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'scope_flags_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.action).toBe('scope_flags_update');
    // hide it: the rule door then refuses it
    const r3 = await api.call('get', '/settings/scope-flags');
    const hide = await api.call('put', '/settings/scope-flags', { reason: 'LS-6 test: hide the flag', flags: [{ code: tag, label_en: 'LS6 Test Flag', expr_cols: ['scope_grid_power', 'scope_optical_fiber'], is_active: false }] }, { 'if-match': r3.headers['etag'] as string });
    expect(hide.status).toBe(200);
    await db.query(`DELETE FROM scope_flags WHERE code = $1`, [tag]);
  });

  it('refuses changing the definition of an engine flag and an unknown site column', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/settings/scope-flags');
    const sys = await api.call('put', '/settings/scope-flags', { reason: 'LS-6 test: engine flag', flags: [{ code: 'grid_power', label_en: 'x', expr_cols: ['scope_optical_fiber'] }] }, { 'if-match': r.headers['etag'] as string });
    expect(sys.status).toBe(422);
    const bad = await api.call('put', '/settings/scope-flags', { reason: 'LS-6 test: bad column', flags: [{ code: 'zzbad', label_en: 'Bad', expr_cols: ['not_a_column'] }] }, { 'if-match': r.headers['etag'] as string });
    expect(bad.status).toBe(422);
  });
});
