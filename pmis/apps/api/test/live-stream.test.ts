import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb, type Api } from './helpers';
import { GECOL, team, type Team } from './reg-helpers';

/**
 * UX-7: the live stream announces which record changed (ids only), and only to people who may read that record (row security). Needs the test database.
 */
let app: NestExpressApplication;
let db: PgClient;
let port: number;

beforeAll(async () => {
  app = await startApp();
  await app.listen(0, '127.0.0.1');
  port = (app.getHttpServer().address() as AddressInfo).port;
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

/** Opens the stream of one signed-in client and collects what it receives. */
function open(api: Api): { text: () => string; close: () => void; ready: Promise<void> } {
  let buf = '';
  let onReady: () => void = () => undefined;
  const ready = new Promise<void>((r) => { onReady = r; });
  const req = http.get({ host: '127.0.0.1', port, path: '/api/v1/live/stream', headers: { Cookie: `pmis_session=${api.token}`, 'X-PMIS-Live': '1', 'X-Forwarded-For': api.ip, Accept: 'text/event-stream' } }, (res) => {
    res.setEncoding('utf8');
    res.on('data', (c: string) => { buf += c; if (buf.includes('event: ready')) onReady(); });
  });
  req.on('error', () => undefined);
  return { text: () => buf, close: () => req.destroy(), ready };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('live stream (UX-7)', () => {
  it('announces a saved record to people who may read it, with ids only, and to nobody else', async () => {
    const g: Team = await team(app, db, 'gecol', 'gecol', 7);
    const other: Team = await team(app, db, 'procurement', 'procurement', 1);
    const mine = open(g.review.api);
    const outsider = open(other.entry.api);
    await Promise.all([mine.ready, outsider.ready]);

    const created = await g.entry.api.call('post', '/registers/gecol/records', { site_id: g.site.id, data: GECOL });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    await wait(1500);

    const seen = mine.text();
    expect(seen).toContain('event: change');
    expect(seen).toContain(id);
    const line = seen.split('\n').find((l) => l.startsWith('data: ') && l.includes(id))!;
    expect(Object.keys(JSON.parse(line.slice(6))).sort()).toEqual(['at', 'by', 'id', 'key', 'kind']);
    // the person who cannot view the register learns nothing: not the id, not that something happened
    expect(outsider.text()).not.toContain(id);
    expect(outsider.text()).not.toContain('event: change');
    mine.close();
    outsider.close();
  });

  it('needs a session', async () => {
    const status = await new Promise<number>((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/api/v1/live/stream' }, (res) => { resolve(res.statusCode ?? 0); res.resume(); });
    });
    expect(status).toBe(401);
  });
});
