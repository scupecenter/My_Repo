import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

/**
 * L4-4 state kinds and colours (migrations 99995/99996, renumbered from 10021/10022):
 * the closed eight kinds on list_values (lock included) and the guarded
 * state_kinds.colours setting. The colour change is restored at the end so
 * parallel suites on the shared database see the shipped defaults.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let user: Actor;
const LIST = `SKC${randomBytes(3).toString('hex').toUpperCase()}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db, true);
  user = await actor(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('L4-4 state kinds and colours (migrations 99995/99996)', () => {
  it('defaults: eight kinds null, ten PMO kinds with their named colours; any signed-in user reads', async () => {
    const res = await user.api.call('get', '/settings/state-kind-colours');
    expect(res.status).toBe(200);
    for (const k of ['open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral', 'lock']) {
      expect(res.body.colours[k]).toBeNull();
    }
    expect(res.body.colours.pmo_on_track).toBe('#157347');
    expect(res.body.colours.pmo_at_risk).toBe('#9a6a00');
    expect(res.body.colours.pmo_late).toBe('#b42318');
    expect(res.body.colours.pmo_gate_pass).toBe('#157347');
    expect(res.body.colours.pmo_gate_conditional).toBe('#9a6a00');
    expect(res.body.colours.pmo_gate_kill).toBe('#5b21b6');
    expect(res.body.colours.pmo_risk_low).toBe('#157347');
    expect(res.body.colours.pmo_risk_medium).toBe('#9a6a00');
    expect(res.body.colours.pmo_risk_high).toBe('#b42318');
    expect(res.body.colours.pmo_risk_critical).toBe('#7a1f1f');
  });

  it('saves only for System Admin, validates kinds and colours, and restores the default', async () => {
    const before = (await admin.api.call('get', '/settings/state-kind-colours')).body;
    const denied = await user.api.call('put', '/settings/state-kind-colours', {
      colours: { done: '#112233' }, reason: 'test', version: before.version,
    });
    expect(denied.status).toBeGreaterThanOrEqual(400);
    const bogus = await admin.api.call('put', '/settings/state-kind-colours', {
      colours: { bogus: '#112233' }, reason: 'test', version: before.version,
    });
    expect(bogus.status).toBeGreaterThanOrEqual(400);
    const badColour = await admin.api.call('put', '/settings/state-kind-colours', {
      colours: { done: 'red' }, reason: 'test', version: before.version,
    });
    expect(badColour.status).toBeGreaterThanOrEqual(400);
    const saved = await admin.api.call('put', '/settings/state-kind-colours', {
      colours: { done: '#112233', lock: null }, reason: 'test', version: before.version,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.version).toBe(before.version + 1);
    expect(saved.body.colours.done).toBe('#112233');
    expect(saved.body.colours.lock).toBeNull();
    const restored = await admin.api.call('put', '/settings/state-kind-colours', {
      colours: { done: before.colours.done }, reason: 'restore default', version: saved.body.version,
    });
    expect(restored.status).toBe(200);
    expect(restored.body.colours.done).toBe(before.colours.done);
  });

  it('the kind column: lock is stored, bogus kinds are refused by the database', async () => {
    const cols = await db.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'list_values' AND column_name = 'kind'`,
    );
    expect(cols.rows).toHaveLength(1);
    await expect(
      db.query(`UPDATE public.list_values SET kind = 'bogus' WHERE id = (SELECT id FROM public.list_values LIMIT 1)`),
    ).rejects.toThrow();
    const created = await admin.api.call('post', '/list-catalogues', {
      code: LIST, name_en: `SKC ${LIST}`, reason: 'state kind colours suite list',
    });
    expect(created.status).toBeLessThan(300);
    const value = await admin.api.call('post', `/list-catalogues/${LIST}/values`, {
      code: 'frozen', label_en: 'Frozen', kind: 'lock', reason: 'lock kind value',
    });
    expect(value.status).toBeLessThan(300);
    const row = await db.query('SELECT kind FROM public.list_values WHERE catalogue_code = $1 AND code = $2', [LIST, 'frozen']);
    expect(row.rows[0].kind).toBe('lock');
  });
});
