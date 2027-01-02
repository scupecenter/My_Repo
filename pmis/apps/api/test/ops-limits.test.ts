import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpsLimitsService } from '../src/ops/ops-limits.service';
import { applyLimits, isVolumeLimitKey, limit, loginLimits, OPS_LIMIT_DEFAULTS, rawLimit, resetLimits, UNLIMITED_LIMIT, VOLUME_LIMIT_KEYS } from '../src/common/ops-limits';
import { q } from './calc-helpers';
import { Api, delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Operational limits (migration 0402): GET / PUT /settings/ops-limits. Every default is the number the code used before. Only a System Admin changes a value, with a reason,
 * a step-up and If-Match; every change is audited. The suite always puts the setting back to "all defaults".
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
let delegateAll: Actor;
const REASON = 'Review item 5 test';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, delegateAll.user.id, [['settings', 'edit']]);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ops.limits'`);
  await db.end();
  await app.close();
  resetLimits();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/ops-limits');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/ops-limits', body, tag === undefined ? {} : { 'If-Match': tag });
const audits = () => q<{ before: any; after: any; reason: string }>(db, `SELECT before, after, reason FROM audit_log WHERE action = 'ops_limits_update' AND entity_id = 'ops.limits' ORDER BY id`);
const reset = async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
};

describe('defaults', () => {
  it('the catalogue defaults are the numbers the code used before and match the code defaults', async () => {
    await reset();
    const r = await read(admin);
    expect(r.status).toBe(200);
    const byKey = Object.fromEntries((r.body.items as { key: string; default: number; value: number; is_default: boolean; min: number; max: number }[]).map((i) => [i.key, i]));
    expect(Object.keys(byKey).sort()).toEqual(Object.keys(OPS_LIMIT_DEFAULTS).sort());
    for (const [k, v] of Object.entries(OPS_LIMIT_DEFAULTS)) {
      expect(byKey[k]!.default).toBe(v);
      expect(byKey[k]!.value).toBe(v);
      expect(byKey[k]!.is_default).toBe(true);
      expect(byKey[k]!.min).toBeLessThanOrEqual(v);
      expect(byKey[k]!.max).toBeGreaterThanOrEqual(v);
    }
    expect(limit('session.idle_hours')).toBe(8);
  });

  it('a plain user is refused (N-050); a settings editor and a System Admin read; only a System Admin can edit', async () => {
    const refused = await read(plain);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('module_forbidden');
    for (const [who, can] of [[delegateAll, false], [admin, true]] as [Actor, boolean][]) {
      const r = await read(who);
      expect(r.status).toBe(200);
      expect(etag(r)).toMatch(/^"\d{1,10}"$/);
      expect(r.body.can_edit).toBe(can);
    }
    expect((await new Api(app).raw('get', '/settings/ops-limits')).status).toBe(401);
    const tag = etag(await read(admin));
    for (const who of [plain, delegateAll]) {
      const r = await put(who, { values: { 'session.idle_hours': 4 }, reason: REASON }, tag);
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('action_forbidden');
    }
    expect(await audits()).toHaveLength(0);
  });
});

describe('PUT /settings/ops-limits', () => {
  it('checks the body, If-Match, ranges and the step-up', async () => {
    await reset();
    const tag = etag(await read(admin));
    expect((await put(admin, { values: { 'session.idle_hours': 4 }, reason: REASON })).status).toBe(428);
    expect((await put(admin, { values: { 'session.idle_hours': 4 }, reason: 'x' }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'nope.key': 4 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'session.idle_hours': 0 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'session.idle_hours': 2.5 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'stepup.seconds': 5 }, reason: REASON }, tag)).status).toBe(422);
    const shorter = await put(admin, { values: { 'session.idle_hours': 10, 'session.absolute_hours': 6 }, reason: REASON }, tag);
    expect(shorter.status).toBe(422);
    expect((await put(admin, { values: { 'session.idle_hours': 4 }, reason: REASON }, '"1"')).status).toBe(412);
    expect((await put(noStep, { values: { 'session.idle_hours': 4 }, reason: REASON }, tag)).status).toBe(401);
    expect(await audits()).toHaveLength(0);
  });

  it('saves, audits, reads back, and the database functions use the new numbers; leaving a key out resets it', async () => {
    await reset();
    const before = await audits();
    const r = await put(admin, { values: { 'session.idle_hours': 2, 'session.absolute_hours': 5, 'stepup.seconds': 120, 'import.max_rows': 777 }, reason: REASON }, etag(await read(admin)));
    expect(r.status).toBe(200);
    const items = Object.fromEntries((r.body.items as { key: string; value: number; is_default: boolean }[]).map((i) => [i.key, i]));
    expect(items['session.idle_hours']).toMatchObject({ value: 2, is_default: false });
    expect(items['export.max_rows']).toMatchObject({ value: 100000, is_default: true });
    expect((await q<{ s: number; i: number }>(db, `SELECT ops_limit('stepup.seconds') AS s, ops_limit('session.idle_hours') AS i`))[0]).toEqual({ s: 120, i: 2 });
    const a = await audits();
    expect(a).toHaveLength(before.length + 1);
    expect(a.at(-1)).toMatchObject({ before: {}, after: { 'session.idle_hours': 2, 'session.absolute_hours': 5, 'stepup.seconds': 120, 'import.max_rows': 777 }, reason: REASON });
    // the same values again: nothing to change
    expect((await put(admin, { values: { 'session.idle_hours': 2, 'session.absolute_hours': 5, 'stepup.seconds': 120, 'import.max_rows': 777 }, reason: REASON }, etag(await read(admin)))).status).toBe(409);
    // a key that is left out goes back to its default
    const back = await put(admin, { values: { 'session.idle_hours': 2 }, reason: REASON }, etag(await read(admin)));
    expect(back.status).toBe(200);
    expect((await q<{ s: number }>(db, `SELECT ops_limit('stepup.seconds') AS s`))[0]!.s).toBe(300);
  });
});

describe('account lockout and sign-in windows (migration 4005)', () => {
  it('are in the catalogue with the old numbers and are range-checked', async () => {
    await reset();
    const r = await read(admin);
    const byKey = Object.fromEntries((r.body.items as { key: string; value: number; group: string }[]).map((i) => [i.key, i]));
    expect(['lockout.failures', 'lockout.minutes', 'lockout.known_ip_days', 'signin.pending_minutes', 'totp.enrol_minutes'].map((k) => byKey[k]?.value)).toEqual([5, 15, 90, 5, 10]);
    const tag = etag(r);
    expect((await put(admin, { values: { 'lockout.failures': 2 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'lockout.minutes': 0 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'lockout.known_ip_days': 366 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'lockout.failures': 3, 'lockout.minutes': 30 }, reason: REASON }, tag)).status).toBe(200);
    await reset();
  });
});

describe('sign-in rate limits (migration 0563)', () => {
  it('are in the catalogue with the old numbers, are range-checked, and loginLimits() follows a saved value', async () => {
    await reset();
    const r = await read(admin);
    const byKey = Object.fromEntries((r.body.items as { key: string; value: number; group: string }[]).map((i) => [i.key, i]));
    expect(['login.ip_attempts', 'login.ip_window_seconds', 'login.ip_base_seconds', 'login.ip_max_seconds', 'login.identifier_attempts'].map((k) => byKey[k]?.value)).toEqual([10, 900, 2, 60, 5]);
    expect(loginLimits()).toEqual({ perIp: 10, windowMs: 900_000, baseSeconds: 2, maxSeconds: 60, perIdentifier: 5 });
    const tag = etag(r);
    expect((await put(admin, { values: { 'login.ip_attempts': 1 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'login.ip_base_seconds': 30, 'login.ip_max_seconds': 10 }, reason: REASON }, tag)).status).toBe(422);
    const ok = await put(admin, { values: { 'login.ip_attempts': 20, 'login.ip_window_seconds': 600, 'login.identifier_attempts': 8 }, reason: REASON }, tag);
    expect(ok.status).toBe(200);
    await app.get(OpsLimitsService).refresh();
    expect(loginLimits()).toMatchObject({ perIp: 20, windowMs: 600_000, perIdentifier: 8, baseSeconds: 2, maxSeconds: 60 });
    await reset();
    resetLimits();
    expect(loginLimits().perIp).toBe(10);
  });
});

describe('password policy, lockout and invitations (9632, card 17)', () => {
  it('are in the catalogue with the previous numbers, refuse max below min, and follow a saved value', async () => {
    await reset();
    const r = await read(admin);
    const byKey = Object.fromEntries((r.body.items as { key: string; value: number; group: string }[]).map((i) => [i.key, i]));
    const keys = ['password.min_length', 'password.max_length', 'password.require_upper', 'password.require_lower', 'password.require_digit', 'password.require_symbol', 'login.lock_attempts', 'login.lock_minutes', 'invitations.enabled'];
    expect(keys.map((k) => byKey[k]?.value)).toEqual([12, 128, 0, 0, 0, 0, 5, 15, 1]);
    expect(keys.every((k) => byKey[k]?.group === 'security')).toBe(true);
    const tag = etag(r);
    expect((await put(admin, { values: { 'password.min_length': 40, 'password.max_length': 32 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'password.min_length': 4 }, reason: REASON }, tag)).status).toBe(422);
    const ok = await put(admin, { values: { 'password.min_length': 16, 'password.require_digit': 1, 'login.lock_attempts': 3, 'login.lock_minutes': 30, 'invitations.enabled': 0 }, reason: REASON }, tag);
    expect(ok.status).toBe(200);
    await app.get(OpsLimitsService).refresh();
    expect(limit('password.min_length')).toBe(16);
    expect(limit('login.lock_attempts')).toBe(3);
    expect(limit('invitations.enabled')).toBe(0);
    expect((await q<{ n: number }>(db, `SELECT ops_limit('login.lock_minutes') AS n`))[0]!.n).toBe(30);
    resetLimits();
    expect(limit('password.min_length')).toBe(12);
  });
});

describe('account recovery and permanent lock (migration 12310, SEC27-04)', () => {
  it('are in the catalogue with safe defaults, range-checked, and cross-checked', async () => {
    const byKey = Object.fromEntries((r.body.items as { key: string; value: number; group: string; unit: string }[]).map((i) => [i.key, i]));
    const keys = ['recovery.email_enabled', 'recovery.sms_enabled', 'recovery.admin_enabled', 'recovery.link_minutes', 'recovery.code_minutes',
      'recovery.request_ip_limit', 'recovery.request_identifier_limit', 'recovery.request_window_minutes', 'recovery.confirm_ip_limit',
      'recovery.code_attempts', 'recovery.delay_base_seconds', 'recovery.delay_max_seconds', 'recovery.require_extra_factor',
      'recovery.notify_admin', 'lockout.permanent_failures', 'lockout.notify_admin'];
    expect(keys.map((k) => byKey[k]?.value)).toEqual([1, 1, 1, 30, 10, 10, 3, 60, 20, 5, 2, 60, 0, 1, 0, 1]);
    expect(keys.every((k) => byKey[k]?.group === 'sessions')).toBe(true);
    expect((await put(admin, { values: { 'recovery.code_minutes': 1 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'recovery.delay_base_seconds': 30, 'recovery.delay_max_seconds': 10 }, reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { values: { 'lockout.permanent_failures': 5 }, reason: REASON }, tag)).status).toBe(422); // must exceed lockout.failures
    expect((await put(admin, { values: { 'lockout.permanent_failures': 10, 'recovery.sms_enabled': 0 }, reason: REASON }, tag)).status).toBe(200);

describe('volume limits are raisable and removable (item 20)', () => {
  it('0 removes a volume limit in code; safety limits are untouched', () => {
    applyLimits({ 'import.max_rows': 0, 'export.max_rows': 0, 'session.idle_hours': 0 },
      ['import.max_rows', 'export.max_rows', 'session.idle_hours']);
    try {
      expect(rawLimit('import.max_rows')).toBe(0);
      expect(limit('import.max_rows')).toBe(UNLIMITED_LIMIT);
      expect(limit('export.max_rows')).toBe(UNLIMITED_LIMIT);
      // 0 is not a removal value outside the volume keys.
      expect(limit('session.idle_hours')).toBe(0);
      for (const k of VOLUME_LIMIT_KEYS) expect(isVolumeLimitKey(k)).toBe(true);
      expect(isVolumeLimitKey('session.idle_hours')).toBe(false);
      expect(isVolumeLimitKey('rate.search_per_minute')).toBe(false);
    } finally {
      resetLimits();
    }
    expect(limit('import.max_rows')).toBe(OPS_LIMIT_DEFAULTS['import.max_rows']);
