import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, grantProfile, loggedIn, makeAdmin, makeUser, startApp, superDbFor, TestUser } from './helpers';

const BASE = 'https://pmis.test';
import { extractUrls, fetchPreview, isPrivateAddress, normalizeUrl, refusedReason, urlHash } from '../src/messages/link-previews';

// Link previews (migration 8074, contract 0.15.9876; design docs/spec/connect-link-previews.md): the guarded master door
// connect.features.link_previews (OFF by default: nothing fetched, nothing carried), the global link_previews cache (one
// fetch serves every reader), the per-message sender hide with Undo, the reader's personal choices in ui_prefs.connect,
// the domain lists and the per-message cap, the SSRF guard, robots, timeout and retry-once, and the settings door.
// Stacked on the M1/M2 + FT-10 + reactions + search + pins + channel-threads + presence chain.

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp({ appBaseUrl: BASE, databaseUrl: process.env.TEST_DATABASE_URL_CLPR as string });
  db = await superDbFor('CLPR');
});
afterAll(async () => {
  await app.close();
  await db.end();
});

interface Pair { a: TestUser; b: TestUser; aApi: Api; bApi: Api }
async function pair(): Promise<Pair> {
  const a = await makeUser(db, { assigned: true });
  const b = await makeUser(db, { assigned: true });
  return { a, b, aApi: await loggedIn(app, a), bApi: await loggedIn(app, b) };
}

const FEATURES_ON = { enabled: true, allow_edit: true, allow_delete: true, allow_forward: true, show_read_state: true };
const LP_ON = { enabled: true, max_previews_per_message: 3, fetch_timeout_ms: 3000, cache_ttl_hours: 24, allowed_schemes: ['https'], blocked_domains: [], allowed_domains: [], show_images: true, previews_in_e2e_threads: false };
const msgOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
const lpOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.link_previews'`, [JSON.stringify({ ...LP_ON, ...over })]);
const lpOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.link_previews'`);

beforeAll(msgOn);

const url = 'https://example.com/articles/alpha';
const hash = urlHash(normalizeUrl(url));
const storeRow = (u: string) =>
  db.query(
    `INSERT INTO link_previews (url_hash, url, state, title, description, image_url, site_name, fetched_at, attempts)
     VALUES ($1, $2, 'ok', 'The Alpha Article', 'A line about alpha', 'https://example.com/a.png', 'Example', now(), 1)
     ON CONFLICT (url_hash) DO UPDATE SET state = 'ok', title = EXCLUDED.title, fetched_at = now(), attempts = 1`,
    [urlHash(normalizeUrl(u)), normalizeUrl(u)]);
const sendThread = async (q: Pair, body: string) =>
  (await q.aApi.call('post', '/messages/threads', { to_user_id: q.b.id, subject: 'Previews', body })).body as { id: string };
const threadOf = async (q: Pair, id: string) =>
  (await q.aApi.call('get', `/messages/threads/${id}`)).body as {
    original: { id: string; body: string; link_previews: { url: string; url_hash: string; state: string; title: string | null }[] };
    replies: { id: string; link_previews: { url: string; state: string }[] }[];
  };

describe('the connect.features.link_previews switch', () => {
  it('is off by default: no payload carries cards, hide is refused, the features read is closed', async () => {
    await lpOff();
    const q = await pair();
    expect((await q.aApi.call('get', '/messages/link-previews/features')).body.enabled).toBe(false);
    const th = await sendThread(q, `read ${url} please`);
    const full = await threadOf(q, th.id);
    expect(full.original.link_previews).toEqual([]);
    const hide = await q.aApi.call('post', `/messages/${full.original.id}/link-previews/hide`, { url_hash: hash, hidden: true });
    expect(hide.status).toBe(403);
  });

  it('the settings door: read-only for a plain user, unknown keys 422, If-Match 428/412, audited update', async () => {
    await lpOn();
    const q = await pair();
    const plain = await q.aApi.call('get', '/settings/connect-link-previews');
    expect(plain.status).toBe(200);
    expect(plain.body.can_edit).toBe(false);
    await q.aApi.stepUp(q.a.password);
    expect((await q.aApi.call('put', '/settings/connect-link-previews', { reason: 'Not allowed', value: { enabled: false } }, { 'If-Match': plain.headers['etag'] as string })).status).toBe(403);
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/connect-link-previews');
    const tag = cur.headers['etag'] as string;
    expect((await admin.call('put', '/settings/connect-link-previews', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-link-previews', { reason: 'Bad scheme', value: { allowed_schemes: ['ftp'] } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-link-previews', { reason: 'Bad cap', value: { max_previews_per_message: 42 } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-link-previews', { reason: 'Bad domain', value: { blocked_domains: ['UPPER.example'] } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-link-previews', { reason: 'No tag', value: { show_images: false } })).status).toBe(428);
    const ok = await admin.call('put', '/settings/connect-link-previews', { reason: 'Four a message', value: { max_previews_per_message: 4 } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.max_previews_per_message).toBe(4);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'connect_link_previews_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows).toHaveLength(1);
    const stale = await admin.call('put', '/settings/connect-link-previews', { reason: 'Stale tag', value: { max_previews_per_message: 3 } }, { 'If-Match': tag });
    expect(stale.status).toBe(412);
    await admin.call('put', '/settings/connect-link-previews', { reason: 'Back to defaults', value: LP_ON }, { 'If-Match': ok.headers['etag'] as string });
  });
});

describe('the cards ride the thread payload', () => {
  it('a cached link reads ready with its metadata; an uncached link reads pending; a failed one reads failed', async () => {
    await lpOff();
    const q = await pair();
    const other = 'https://elsewhere.example/page';
    // Sent while the door is off, so no fetch worker ever ran for this message: the uncached link stays pending.
    const th = await sendThread(q, `two links: ${url} and ${other}`);
    await storeRow(url);
    await db.query(
      `INSERT INTO link_previews (url_hash, url, state, fetched_at, attempts) VALUES ($1, $2, 'failed', now(), 1)
       ON CONFLICT (url_hash) DO UPDATE SET state = 'failed', fetched_at = now()`,
      [urlHash(normalizeUrl('https://broken.example/x')), normalizeUrl('https://broken.example/x')]);
    const th2body = `and a third ${'https://broken.example/x'}`;
    await q.aApi.call('post', `/messages/threads/${th.id}/replies`, { body: th2body });
    await lpOn();
    const full = await threadOf(q, th.id);
    const cards = full.original.link_previews;
    expect(cards.find((c) => c.url_hash === hash)).toMatchObject({ state: 'ready', title: 'The Alpha Article', site_name: 'Example' });
    expect(cards.find((c) => c.url === normalizeUrl(other))?.state).toBe('pending');
    const reply = full.replies.find((r) => r.link_previews.length);
    expect(reply?.link_previews[0]?.state).toBe('failed');
    await db.query(`DELETE FROM link_previews WHERE url_hash IN ($1, $2)`, [urlHash(normalizeUrl(other)), urlHash(normalizeUrl('https://broken.example/x'))]);
  });

  it('the per-message cap keeps the first links in text order; the domain lists filter cards', async () => {
    await lpOn({ max_previews_per_message: 2 });
    const q = await pair();
    const u1 = 'https://one.example/1';
    const u2 = 'https://two.example/2';
    const u3 = 'https://three.example/3';
    await storeRow(u1); await storeRow(u2); await storeRow(u3);
    const th = await sendThread(q, `${u1} ${u2} ${u3}`);
    let full = await threadOf(q, th.id);
    expect(full.original.link_previews.map((c) => c.url)).toEqual([normalizeUrl(u1), normalizeUrl(u2)]);
    await lpOn({ max_previews_per_message: 2, blocked_domains: ['two.example'] });
    full = await threadOf(q, th.id);
    expect(full.original.link_previews.map((c) => c.url)).toEqual([normalizeUrl(u1)]);
    await lpOn({ max_previews_per_message: 2, blocked_domains: [], allowed_domains: ['two.example'] });
    full = await threadOf(q, th.id);
    expect(full.original.link_previews.map((c) => c.url)).toEqual([normalizeUrl(u2)]);
    await lpOn();
    await db.query(`DELETE FROM link_previews WHERE url IN ($1, $2, $3)`, [normalizeUrl(u1), normalizeUrl(u2), normalizeUrl(u3)]);
  });

  it('only the sender hides a card, for everyone, with Undo; a hash outside the body is 422', async () => {
    await lpOn();
    const q = await pair();
    await storeRow(url);
    const th = await sendThread(q, `look ${url}`);
    const full = await threadOf(q, th.id);
    const mid = full.original.id;
    // The other participant cannot hide it (403), and a hash the body does not carry is 422.
    expect((await q.bApi.call('post', `/messages/${mid}/link-previews/hide`, { url_hash: hash, hidden: true })).status).toBe(403);
    expect((await q.aApi.call('post', `/messages/${mid}/link-previews/hide`, { url_hash: urlHash('https://not-in-the-body.example/x'), hidden: true })).status).toBe(422);
    expect((await q.aApi.call('post', `/messages/${mid}/link-previews/hide`, { url_hash: hash, hidden: true })).status).toBe(200);
    expect((await threadOf(q, th.id)).original.link_previews).toEqual([]);
    // The sender's Undo brings it back; the other reader sees the same in both directions.
    expect((await q.aApi.call('post', `/messages/${mid}/link-previews/hide`, { url_hash: hash, hidden: false })).status).toBe(200);
    const forB = (await q.bApi.call('get', `/messages/threads/${th.id}`)).body as { original: { link_previews: unknown[] } };
    expect(forB.original.link_previews).toHaveLength(1);
  });
});

describe('the fetch worker', () => {
  it('normalizes and hashes exactly like the SQL door', async () => {
    const cases = ['HTTPS://Example.COM:443/path?q=1#frag.', 'http://foo.bar:80/a(b).', 'https://x.ly', 'https://sub.dom-a.co/p#x'];
    for (const c of cases) {
      const rows = await db.query(`SELECT public.msg_link_url_normalize($1) AS n`, [c]);
      expect(normalizeUrl(c)).toBe(rows.rows[0].n);
      expect(urlHash(normalizeUrl(c))).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(extractUrls(`a ${'https://x.ly/1'}, b https://x.ly/2!`)).toEqual(['https://x.ly/1,', 'https://x.ly/2!']);
  });

  it('the SSRF guard refuses private and internal addresses and unknown schemes', () => {
    expect(refusedReason('http://10.1.2.3/x', ['https'], [])).toBe('scheme');
    expect(refusedReason('https://10.1.2.3/x', ['https'], [])).toBe('private');
    expect(refusedReason('https://127.0.0.1/x', ['https'], [])).toBe('private');
    expect(refusedReason('https://192.168.1.1/x', ['https'], [])).toBe('private');
    expect(refusedReason('https://172.16.0.1/x', ['https'], [])).toBe('private');
    expect(refusedReason('https://169.254.169.254/latest', ['https'], [])).toBe('private');
    expect(refusedReason('https://localhost/x', ['https'], [])).toBe('private');
    expect(refusedReason('https://printer.internal/x', ['https'], [])).toBe('private');
    expect(refusedReason('https://pmis.example.org/x', ['https'], ['pmis.example.org'])).toBe('private');
    expect(refusedReason('https://8.8.8.8/x', ['https'], [])).toBeNull();
    expect(isPrivateAddress('::1')).toBe(true);
    expect(isPrivateAddress('fd00::1')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
  });

  it('fetchPreview parses OG metadata, honors robots, and never throws on a dead host', async () => {
    const page = `<html><head><title>Fallback Title</title>
      <meta property="og:title" content="The OG Title">
      <meta property="og:description" content="The OG line">
      <meta property="og:image" content="https://cdn.example/pic.png">
      <meta property="og:site_name" content="Example Site"></head><body></body></html>`;
    const okFetch = (async (input: string | URL) => {
      const u = String(input);
      if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /private\n', { status: 200 });
      return new Response(page, { status: 200, headers: { 'content-type': 'text/html' } });
    }) as typeof fetch;
    const pub = { lookupImpl: async () => [{ address: '93.184.216.34' }] };
    const good = await fetchPreview('https://example.com/a', { timeoutMs: 1000, allowedSchemes: ['https'], ownHosts: [], fetchImpl: okFetch, ...pub });
    expect(good).toMatchObject({ state: 'ok', title: 'The OG Title', description: 'The OG line', image_url: 'https://cdn.example/pic.png', site_name: 'Example Site' });
    const blocked = await fetchPreview('https://example.com/private/1', { timeoutMs: 1000, allowedSchemes: ['https'], ownHosts: [], fetchImpl: okFetch, ...pub });
    expect(blocked.state).toBe('refused');
    const dead = await fetchPreview('https://example.com/a', { timeoutMs: 1000, allowedSchemes: ['https'], ownHosts: [], fetchImpl: (async () => { throw new Error('boom'); }) as typeof fetch, ...pub });
    expect(dead.state).toBe('failed');
    const dnsFail = await fetchPreview('https://nope.invalid/x', { timeoutMs: 1000, allowedSchemes: ['https'], ownHosts: [], fetchImpl: okFetch, lookupImpl: async () => { throw new Error('nxdomain'); } });
    expect(dnsFail.state).toBe('failed');
    const resolvedPrivate = await fetchPreview('https://sneaky.example/x', { timeoutMs: 1000, allowedSchemes: ['https'], ownHosts: [], fetchImpl: okFetch, lookupImpl: async () => [{ address: '10.9.9.9' }] });
    // SSRF via redirect: a public URL bouncing to a private/own host is refused at that hop, never fetched.
    const fetched: string[] = [];
    const bounce = (async (u: string) => {
      fetched.push(String(u));
      if (String(u).includes('/robots.txt')) return new Response('', { status: 404 });
      return new Response('', { status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data/' } });
    }) as typeof fetch;
    const bounced = await fetchPreview('https://example.com/a', { timeoutMs: 1000, allowedSchemes: ['https'], ownHosts: [], fetchImpl: bounce, ...pub });
    expect(bounced.state).toBe('refused');
    expect(fetched.some((u) => u.includes('169.254'))).toBe(false);
    // A redirect to another public host is followed by hand and re-checked (DNS + guard) at the new hop.
    const hopFetch = (async (u: string) => {
      if (String(u).includes('/robots.txt')) return new Response('', { status: 404 });
      if (String(u).startsWith('https://example.com/')) return new Response('', { status: 301, headers: { location: 'https://cdn.example.net/final' } });
      return new Response('<html><head><title>Final</title></head></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }) as typeof fetch;
    const followed = await fetchPreview('https://example.com/a', { timeoutMs: 1000, allowedSchemes: ['https'], ownHosts: [], fetchImpl: hopFetch, ...pub });
    expect(followed).toMatchObject({ state: 'ok', title: 'Final' });
    // A redirect loop stops at the hop cap instead of spinning.
    const loop = (async (u: string) => String(u).includes('/robots.txt')
      ? new Response('', { status: 404 })
      : new Response('', { status: 302, headers: { location: 'https://example.com/a' } })) as typeof fetch;
    const looped = await fetchPreview('https://example.com/a', { timeoutMs: 1000, allowedSchemes: ['https'], ownHosts: [], fetchImpl: loop, ...pub });
    expect(looped.state).toBe('failed');
    expect(resolvedPrivate.state).toBe('refused');
  });

  it('a send triggers a fetch through the stale door, and the store keeps an ok row over a later failure', async () => {
    await lpOn();
    const q = await pair();
    const u = 'https://worker-trigger.invalid/page';
    await sendThread(q, `trigger ${u}`);
    // The worker fetches in the background: the .invalid DNS lookup fails and the cache gains a failed row.
    let row: { state: string } | undefined;
    for (let i = 0; i < 120; i += 1) {
      const r = await db.query(`SELECT state FROM link_previews WHERE url_hash = $1`, [urlHash(normalizeUrl(u))]);
      row = r.rows[0] as { state: string } | undefined;
      if (row) break;
      await new Promise((res) => setTimeout(res, 250));
    }
    expect(row?.state).toBe('failed');
    // A fresh ok row stands: the store door refuses to let a later failure overwrite it.
    await db.query(`UPDATE link_previews SET state = 'ok', title = 'Recovered', fetched_at = now(), attempts = 1 WHERE url_hash = $1`, [urlHash(normalizeUrl(u))]);
    const stale = await db.query(`SELECT public.msg_link_previews_stale($1::text[], 24) AS r`, [[u]]);
    expect(stale.rows[0].r).toEqual([]);
    // An old failed row is offered once (retry after the TTL), then never again.
    await db.query(`UPDATE link_previews SET state = 'failed', fetched_at = now() - interval '25 hours', attempts = 1 WHERE url_hash = $1`, [urlHash(normalizeUrl(u))]);
    expect((await db.query(`SELECT public.msg_link_previews_stale($1::text[], 24) AS r`, [[u]])).rows[0].r).toHaveLength(1);
    await db.query(`UPDATE link_previews SET attempts = 2 WHERE url_hash = $1`, [urlHash(normalizeUrl(u))]);
    expect((await db.query(`SELECT public.msg_link_previews_stale($1::text[], 24) AS r`, [[u]])).rows[0].r).toEqual([]);
    await db.query(`DELETE FROM link_previews WHERE url_hash = $1`, [urlHash(normalizeUrl(u))]);
  });

  it("the reader's personal choices: preview_images and dismissed_previews ride ui_prefs.connect, bad values 422", async () => {
    await lpOn();
    const q = await pair();
    const tag = String((await q.aApi.call('get', '/me/profile')).headers.etag);
    const ok = await q.aApi.call('patch', '/me/profile', { ui_prefs: { connect: { preview_images: false, dismissed_previews: [hash] } } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    const prof = (await q.aApi.call('get', '/me/profile')).body as { ui_prefs: { connect?: { preview_images?: boolean; dismissed_previews?: string[] } } };
    expect(prof.ui_prefs.connect?.preview_images).toBe(false);
    expect(prof.ui_prefs.connect?.dismissed_previews).toEqual([hash]);
    const tag2 = String((await q.aApi.call('get', '/me/profile')).headers.etag);
    expect((await q.aApi.call('patch', '/me/profile', { ui_prefs: { connect: { preview_images: 'maybe' } } }, { 'If-Match': tag2 })).status).toBe(422);
    expect((await q.aApi.call('patch', '/me/profile', { ui_prefs: { connect: { dismissed_previews: ['not-a-hash'] } } }, { 'If-Match': tag2 })).status).toBe(422);
  });
});

describe('internal links resolve from the app data (design item 4)', () => {
  it('a thread link shows the subject to a participant and a no-access card to an outsider; a dashboard link gets a generic card; own hosts are never fetched', async () => {
    await lpOn();
    const q = await pair();
    const d = await makeUser(db, { assigned: true });
    const t2 = (await q.aApi.call('post', '/messages/threads', { to_user_id: d.id, subject: 'Secret plans', body: 'hi' })).body as { id: string };
    const base = BASE;
    const t1 = await sendThread(q, `see ${base}/connect/chat/${t2.id} and ${base}/dashboard`);
    const cached = await db.query('SELECT 1 FROM link_previews WHERE url_hash = $1', [urlHash(normalizeUrl(`${base}/connect/chat/${t2.id}`))]);
    expect(cached.rowCount).toBe(0);
    const asA = (await q.aApi.call('get', `/messages/threads/${t1.id}`)).body as { original: { link_previews: Record<string, unknown>[] } };
    const threadCard = asA.original.link_previews.find((c) => c.internal_kind === 'thread');
    expect(threadCard).toMatchObject({ source: 'internal', no_access: false, title: 'Secret plans', state: 'ready' });
    const dashCard = asA.original.link_previews.find((c) => c.internal_kind === 'dashboard');
    expect(dashCard).toMatchObject({ source: 'internal', no_access: false, title: null });
    const asB = (await q.bApi.call('get', `/messages/threads/${t1.id}`)).body as { original: { link_previews: Record<string, unknown>[] } };
    const bCard = asB.original.link_previews.find((c) => c.internal_kind === 'thread');
    expect(bCard).toMatchObject({ no_access: true, title: null });
  });

  it('a register-record link follows the module grant and the region visibility', async () => {
    await lpOn();
    const q = await pair();
    // a custom_ key with is_custom, so the data-reset coverage guard classifies this fixture register (custom_registers, 0592)
    await db.query(`INSERT INTO register_definitions (register_key, name_en, module_key, enabled, is_active, site_scoped, is_custom)
      VALUES ('custom_lp_test_reg', 'LP Test Register', 'lp_test_mod', true, true, false, true) ON CONFLICT (register_key) DO NOTHING`);
    const rec = await db.query(`INSERT INTO register_records (entity_id, register_key, is_current, is_global, state)
      VALUES (gen_random_uuid(), 'custom_lp_test_reg', true, true, 'approved') RETURNING id`);
    const rid = rec.rows[0].id as string;
    const t = await sendThread(q, `record ${BASE}/registers/custom_lp_test_reg/records/${rid}`);
    const read = async () =>
      ((await q.aApi.call('get', `/messages/threads/${t.id}`)).body as { original: { link_previews: Record<string, unknown>[] } }).original.link_previews[0];
    expect(await read()).toMatchObject({ internal_kind: 'register-record', no_access: true });
    await grantProfile(db, q.a.id, [['lp_test_mod', 'view']]);
    expect(await read()).toMatchObject({ internal_kind: 'register-record', no_access: false, title: 'LP Test Register', description: 'approved' });
  });
});
