import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetLimits } from '../src/common/ops-limits';
import { sha256Hex } from '../src/auth/session.service';
import { loggedIn, makeUser, startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/** S-9 (migration 0911): a System Admin session ends after session.admin_idle_minutes without activity; everyone else keeps session.idle_hours. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ops.limits'`);
  await db.end();
  await app.close();
  resetLimits();
});

const idle = (token: string, minutes: number) =>
  db.query(`UPDATE user_sessions SET last_activity_at = now() - make_interval(mins => $2) WHERE token_hash = $1`, [sha256Hex(token), minutes]);

describe('administrator idle timeout (S-9)', () => {
  it('the catalogue carries the key: default 480 minutes, range 5 to 480, group sessions', async () => {
    const r = await db.query(`SELECT e AS entry FROM jsonb_array_elements(ops_limits_catalogue()) e WHERE e->>'key' = 'session.admin_idle_minutes'`);
    expect(r.rowCount).toBe(1);
    expect(r.rows[0].entry).toMatchObject({ group: 'sessions', unit: 'minutes', default: 480, min: 5, max: 480 });
  });

  it('by default an administrator keeps the old 8 hours (nothing changes until it is lowered)', async () => {
    const admin = await plainAdmin(app, db);
    await idle(admin.api.token!, 479);
    expect((await admin.api.call('get', '/auth/session')).status).toBe(200);
    await idle(admin.api.token!, 481);
    expect((await admin.api.call('get', '/auth/session')).status).toBe(401);
  });

  it('a lowered limit ends an administrator session at once and leaves another user on the general rule', async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call('get', '/settings/ops-limits');
    const put = await admin.api.call('put', '/settings/ops-limits', { values: { 'session.admin_idle_minutes': 30 }, reason: 'S-9 idle timeout test' }, { 'If-Match': String(cur.headers.etag) });
    expect(put.status).toBe(200);

    const interval = await db.query('SELECT session_idle_interval($1) AS a, session_idle_interval($2) AS u', [admin.user.id, (await makeUser(db, { assigned: true })).id]);
    expect(interval.rows[0].a).toMatchObject({ minutes: 30 });
    expect(interval.rows[0].u).toMatchObject({ hours: 8 });

    const other = await loggedIn(app, await makeUser(db, { assigned: true }));
    await idle(other.token!, 31);
    expect((await other.call('get', '/auth/session')).status).toBe(200); // 31 minutes idle is fine for a non-admin

    await idle(admin.api.token!, 29);
    expect((await admin.api.call('get', '/auth/session')).status).toBe(200);
    await idle(admin.api.token!, 31);
    const res = await admin.api.call('get', '/auth/session');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('unauthenticated');
  });
});
