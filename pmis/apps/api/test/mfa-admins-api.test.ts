import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Two-factor required for System Admin accounts (S-1, migration 3011, contract `settings`): GET and PUT /settings/mfa-admins. System Admin only; the write needs a
 * reason, a step-up and If-Match and is audited (mfa_admins_update). The switch is off by default; every test puts it back off, so another suite's logins are not affected.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStepUp: Actor;
let plain: Actor;
const REASON = 'Admins sign in with a second factor';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  noStepUp = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await setTo(false);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/mfa-admins');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/mfa-admins', body, tag === undefined ? {} : { 'If-Match': tag });
/** Puts the switch in the state; 409 means it already is. */
async function setTo(on: boolean): Promise<void> {
  const r = await put(admin, { enabled: on, reason: REASON }, etag(await read(admin)));
  expect([200, 409]).toContain(r.status);
}

describe('GET /settings/mfa-admins', () => {
  it('a System Admin reads the policy with an ETag, off by default; anyone else is refused', async () => {
    await setTo(false);
    const r = await read(admin);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, can_edit: true });
    expect(etag(r)).toMatch(/^"\d+"$/);
    expect((await read(plain)).status).toBe(403);
  });
});

describe('PUT /settings/mfa-admins', () => {
  it('refuses a person who is not a System Admin, a missing step-up, a missing or stale If-Match and a bad body', async () => {
    const tag = etag(await read(admin));
    expect((await put(plain, { enabled: true, reason: REASON }, tag)).status).toBe(403);
    const noStep = await put(noStepUp, { enabled: true, reason: REASON }, tag);
    expect([401, 403]).toContain(noStep.status);
    expect((await put(admin, { enabled: true, reason: REASON })).status).toBe(428);
    expect((await put(admin, { enabled: true, reason: REASON }, '"999999"')).status).toBe(412);
    expect((await put(admin, { enabled: true }, tag)).status).toBe(422);
    expect((await put(admin, { enabled: true, reason: 'no' }, tag)).status).toBe(422);
    expect((await put(admin, { enabled: 'yes', reason: REASON }, tag)).status).toBe(422);
    expect((await put(admin, { enabled: true, reason: REASON, extra: 1 }, tag)).status).toBe(422);
    expect((await read(admin)).body.enabled).toBe(false);
  });

  it('turns the policy on and off with a reason, bumps the ETag, audits both changes and refuses the value already in force', async () => {
    await setTo(false);
    const before = await read(admin);
    const on = await put(admin, { enabled: true, reason: REASON }, etag(before));
    try {
      expect(on.status).toBe(200);
      expect(on.body).toMatchObject({ enabled: true, can_edit: true });
      expect(on.body.updated_by.id).toBe(admin.user.id);
      expect(etag(on)).not.toBe(etag(before));
      expect((await read(admin)).body.enabled).toBe(true);
      const same = await put(admin, { enabled: true, reason: REASON }, etag(on));
      expect(same.status).toBeGreaterThanOrEqual(400);
      expect(same.status).toBeLessThan(500);
    } finally {
      await setTo(false);
    }
    expect((await read(admin)).body.enabled).toBe(false);
    const au = await db.query(`SELECT reason, before, after FROM audit_log WHERE action = 'mfa_admins_update' ORDER BY id DESC LIMIT 2`);
    expect(au.rows).toHaveLength(2);
    expect(au.rows[0].reason).toBe(REASON);
    expect(JSON.stringify(au.rows[0].after)).toContain('false');
    expect(JSON.stringify(au.rows[1].after)).toContain('true');
  });
});
