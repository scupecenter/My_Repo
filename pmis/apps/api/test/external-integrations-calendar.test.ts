import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/** Calendar sync (migration 12404): off by default, admin-activated, links verify the local row, provider unreachable is 502. */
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

const SECRET = 'test-calendar-secret-0123456789';
const reason = 'calendar sync test';
const UNKNOWN_ID = '00000000-0000-0000-0000-000000000000';

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

describe('calendar sync integration (12404)', () => {
  it('off refuses links; enabling needs a provider and a calendar id; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/calendar/links',
      { entity_type: 'task', local_id: UNKNOWN_ID, reason })).status).toBe(403);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/calendar/links')).status).toBe(403);

    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: {}, secret: SECRET, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google' }, secret: SECRET, reason })).status).toBe(422);
    const saved = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, secret: SECRET, reason });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(SECRET);
  });

  it('a link to a local row that does not exist is 404; the list is empty otherwise', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/calendar/links',
      { entity_type: 'task', local_id: UNKNOWN_ID, reason })).status).toBe(404);
    expect((await api.call('post', '/settings/integrations/external/calendar/links',
      { entity_type: 'site', local_id: UNKNOWN_ID, reason })).status).toBe(404);
    const list = await api.call('get', '/settings/integrations/external/calendar/links');
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([]);
    expect(list.body.events).toEqual([]);
  });

  it('push of an unknown link is 404; pull and busy times are 502 while the provider is unreachable', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/calendar/links/00000000-0000-0000-0000-000000000000/push',
      { reason })).status).toBe(404);
    const pull = await api.call('post', '/settings/integrations/external/calendar/pull',
      { time_min: '2026-12-11T00:00:00Z', time_max: '2026-12-12T00:00:00Z', reason });
    expect(pull.status).toBe(502);
    const busy = await api.call('get', '/settings/integrations/external/calendar/freebusy?time_min=2026-12-11T00:00:00Z&time_max=2026-12-12T00:00:00Z');
    expect(busy.status).toBe(502);
  });

  it('connection test refuses a viewer and fails closed against the provider with a bad secret', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    expect((await v.call('post', '/settings/integrations/external/calendar/test-connection', { reason })).status).toBe(403);
    const tested = await api.call('post', '/settings/integrations/external/calendar/test-connection', { reason });
    expect([502, 500]).toContain(tested.status);
    expect(JSON.stringify(tested.body)).not.toContain(SECRET);
  });
});
