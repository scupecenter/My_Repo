import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeUser, startApp, superDb } from './helpers';

// M7 (migration 9414): Do not disturb acts as quiet hours, auto-Away on idle is a personal switch (default off).
let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const quiet = async (id: string): Promise<boolean> => (await db.query(`SELECT notif_user_quiet($1::uuid) AS q`, [id])).rows[0].q as boolean;

describe('presence: DND quiet hours and auto-Away (9414)', () => {
  it('my status reads with auto-Away off by default', async () => {
    const a = await makeUser(db, { assigned: true });
    const api = await loggedIn(app, a);
    const mine = await api.call('get', '/me/presence');
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ status: 'available', auto_away: false, auto_away_minutes: 10 });
  });

  it('DND is quiet hours until it ends; mandatory kinds still pass', async () => {
    const a = await makeUser(db, { assigned: true });
    const api = await loggedIn(app, a);
    expect(await quiet(a.id)).toBe(false);
    expect((await api.call('put', '/me/presence', { status: 'dnd', until: new Date(Date.now() + 3600_000).toISOString() })).status).toBe(204);
    expect(await quiet(a.id)).toBe(true);
    expect((await db.query(`SELECT notif_kind_mandatory('no_holder') AS m`)).rows[0].m).toBe(true);
    await db.query(`UPDATE user_presence SET until = now() - interval '1 minute' WHERE user_id = $1`, [a.id]);
    expect(await quiet(a.id)).toBe(false);
    expect((await api.call('put', '/me/presence', { status: 'busy' })).status).toBe(204);
    expect(await quiet(a.id)).toBe(false);
  });

  it('auto-Away shows Away only when switched on and idle; a heartbeat clears it', async () => {
    const a = await makeUser(db, { assigned: true });
    const b = await makeUser(db, { assigned: true });
    const api = await loggedIn(app, a);
    const other = await loggedIn(app, b);
    expect((await api.call('put', '/me/presence/settings', { auto_away: true, auto_away_minutes: 1 })).status).toBe(204);
    await db.query(`UPDATE user_presence SET last_active = now() - interval '5 minutes' WHERE user_id = $1`, [a.id]);
    const idle = await other.call('get', `/meetings/presence?users=${a.id}`);
    expect(idle.body[a.id]).toMatchObject({ status: 'away', auto: true });
    expect((await api.call('post', '/me/presence/touch')).status).toBe(204);
    const back = await other.call('get', `/meetings/presence?users=${a.id}`);
    expect(back.body[a.id]).toMatchObject({ status: 'available', auto: false });
    expect((await api.call('put', '/me/presence/settings', { auto_away: true, auto_away_minutes: 999 })).status).toBe(422);
    expect((await api.call('put', '/me/presence/settings', { auto_away: false })).status).toBe(204);
  });
});
