import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHmac } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter';
import { inboundSignature, signatureMatches } from '../src/integrations/inbound.service';
import { q } from './calc-helpers';
import { API, startApp, superDb } from './helpers';
import { team, type Team } from './reg-helpers';
import { plainAdmin } from './wf-helpers';

/** FT-06: inbound webhooks. Off by default, admin only, signed, replay-safe, and an accepted call creates one in-app notice and nothing else. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

const BASE = '/settings/integrations/inbound';
const call = (id: string, body: string, h: { ts?: string; delivery?: string; sig?: string | null; secret?: string }) => {
  const ts = h.ts ?? String(Math.floor(Date.now() / 1000));
  const r = request(app.getHttpServer()).post(`${API}/integrations/inbound/${id}`).set('Content-Type', 'application/json');
  if (h.ts !== '') r.set('x-gsdn-timestamp', ts);
  if (h.delivery) r.set('x-gsdn-delivery', h.delivery);
  const sig = h.sig === undefined ? `sha256=${createHmac('sha256', h.secret ?? '').update(`${ts}.${body}`).digest('hex')}` : h.sig;
  if (sig) r.set('x-gsdn-signature', sig);
  return r.send(body);
};

describe('signature helper', () => {
  it('matches only the exact timestamp, body and secret', () => {
    const s = inboundSignature('k'.repeat(20), '1700000000', '{"title":"a"}');
    expect(signatureMatches('k'.repeat(20), '1700000000', '{"title":"a"}', `sha256=${s}`)).toBe(true);
    expect(signatureMatches('k'.repeat(20), '1700000001', '{"title":"a"}', `sha256=${s}`)).toBe(false);
    expect(signatureMatches('k'.repeat(20), '1700000000', '{"title":"b"}', `sha256=${s}`)).toBe(false);
    expect(signatureMatches('x'.repeat(20), '1700000000', '{"title":"a"}', `sha256=${s}`)).toBe(false);
    expect(signatureMatches('k'.repeat(20), '1700000000', '{"title":"a"}', s)).toBe(false);
    expect(signatureMatches('k'.repeat(20), '1700000000', '{"title":"a"}', undefined)).toBe(false);
  });
});

describe('FT-06 inbound webhooks', () => {
  it('is off by default and admin only; a source needs 1 to 20 different active people; the secret is shown once', async () => {
    const admin = await plainAdmin(app, db);
    const g: Team = await team(app, db, 'gecol', 'gecol', 7);
    const cur = await admin.api.call('get', BASE);
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    expect((await g.entry.api.call('get', BASE)).status).toBe(403);
    const src = { label: 'Monitoring', recipients: [admin.user.id], link_path: '/dashboard', active: true, reason: 'Test source' };
    expect((await g.entry.api.call('post', `${BASE}/sources`, src)).status).toBe(403);
    expect((await admin.api.call('post', `${BASE}/sources`, { ...src, recipients: [] })).status).toBe(422);
    expect((await admin.api.call('post', `${BASE}/sources`, { ...src, recipients: [admin.user.id, admin.user.id] })).status).toBe(422);
    expect((await admin.api.call('post', `${BASE}/sources`, { ...src, recipients: ['00000000-0000-4000-8000-000000000999'] })).status).toBe(422);
    expect((await admin.api.call('post', `${BASE}/sources`, { ...src, link_path: 'https://evil.example/x' })).status).toBe(422);
    const added = await admin.api.call('post', `${BASE}/sources`, src);
    expect(added.status).toBe(201);
    expect(typeof added.body.secret).toBe('string');
    expect(added.body.url_path).toBe(`/integrations/inbound/${added.body.source_id}`);
    const listed = await admin.api.call('get', BASE);
    expect(JSON.stringify(listed.body)).not.toContain(added.body.secret as string);
    expect(JSON.stringify(listed.body)).not.toContain('secret_enc');
    const au = await q<{ a: unknown }>(db, `SELECT after AS a FROM audit_log WHERE action = 'inbound_source_save' AND entity_id = '${added.body.source_id}'`);
    expect(au.length).toBeGreaterThan(0);
    expect(JSON.stringify(au[0]!.a)).not.toContain(added.body.secret as string);
    await admin.api.call('post', `${BASE}/sources/${added.body.source_id}/archive`, { reason: 'test cleanup', archived: true });
  });

  it('answers 404 while off, then checks timestamp, delivery id and signature, creates one notice per recipient, and treats a repeat as a duplicate', async () => {
    app.get(RateLimiter).reset();
    const admin = await plainAdmin(app, db);
    const src = await admin.api.call('post', `${BASE}/sources`, { label: 'Receive test', recipients: [admin.user.id], link_path: '/dashboard', active: true, reason: 'Test source' });
    const id = src.body.source_id as string, secret = src.body.secret as string;
    const body = JSON.stringify({ title: 'Pump 3 stopped', message: 'Site RY-01' });
    try {
      expect((await call(id, body, { delivery: 'delivery-0001', secret })).status).toBe(404);          // switch off
      const v = (await admin.api.call('get', BASE)).body.version as number;
      expect((await admin.api.call('put', `${BASE}/enabled`, { enabled: true, reason: 'Test on' }, { 'If-Match': `"${v}"` })).status).toBe(200);
      expect((await call('00000000-0000-4000-8000-000000000001', body, { delivery: 'delivery-0001', secret })).status).toBe(404);   // unknown source
      expect((await call(id, body, { delivery: 'delivery-0001', secret: 'wrong' + secret })).status).toBe(401);
      expect((await call(id, body, { delivery: 'delivery-0001', ts: String(Math.floor(Date.now() / 1000) - 3600), secret })).status).toBe(401);   // stale
      expect((await call(id, body, { secret })).status).toBe(401);                                                                    // no delivery id
      expect((await call(id, body, { delivery: 'delivery-0001', sig: null })).status).toBe(401);
      const before = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM notifications WHERE user_id = '${admin.user.id}' AND kind = 'inbound_notice'`);
      expect(before[0]!.n).toBe(0);
      const ok = await call(id, body, { delivery: 'delivery-0001', secret });
      expect(ok.status).toBe(202);
      expect(ok.body.status).toBe('accepted');
      const again = await call(id, body, { delivery: 'delivery-0001', secret });
      expect(again.status).toBe(202);
      expect(again.body.status).toBe('duplicate');
      const n = await q<{ title: string; link: string }>(db, `SELECT title, link FROM notifications WHERE user_id = '${admin.user.id}' AND kind = 'inbound_notice'`);
      expect(n).toEqual([{ title: 'Pump 3 stopped', link: '/dashboard' }]);
      expect((await call(id, JSON.stringify({ message: 'no title' }), { delivery: 'delivery-0002', secret })).status).toBe(422);
      const ev = await admin.api.call('get', `${BASE}/events`);
      const statuses = (ev.body.items as { status: string }[]).map((e) => e.status);
      expect(statuses).toEqual(expect.arrayContaining(['accepted', 'duplicate', 'rejected']));
      expect(JSON.stringify(ev.body)).not.toContain('Pump 3');                                                                          // no payload is stored in the journal
    } finally {
      const v = (await admin.api.call('get', BASE)).body.version as number;
      await admin.api.call('put', `${BASE}/enabled`, { enabled: false, reason: 'Test off' }, { 'If-Match': `"${v}"` });
      await admin.api.call('post', `${BASE}/sources/${id}/archive`, { reason: 'test cleanup', archived: true });
    }
    expect((await call(id, body, { delivery: 'delivery-0003', secret })).status).toBe(404);                                              // off and archived again
  });
});
