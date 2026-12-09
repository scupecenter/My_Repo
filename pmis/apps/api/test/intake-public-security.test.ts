import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { team, type Team } from './reg-helpers';

/**
 * Batch 5 gap review (0.15.9542): the security tests of the public intake form (0730). The shared link is the only door: it is rate-limited
 * per IP, its token is stored as a hash, the answer never names the site, the register or the owner, only the asked fields are written,
 * markup is refused, the honeypot quietly drops bots, and a replaced or expired link answers the same 404 as a made-up one.
 * Region 7 like the other register suites, one test at a time (the matrix lock).
 */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'issues', 'issues', 7);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const FIELDS = ['pending_issue', 'raised_date', 'issue_status'];
const VALUES = { pending_issue: 'Fence down at the gate', raised_date: '2026-12-09', issue_status: 'Open' };
const makeForm = async (extra: Record<string, unknown> = {}) => {
  const res = await t.entry.api.call('post', '/intake-forms', { name: `SEC ${Date.now()}`, register_key: 'issues', site_id: t.site.id, field_codes: FIELDS, ...extra });
  expect(res.status).toBe(201);
  return res.body as { id: string; token: string; version: number };
};
const lastRecord = async () =>
  (await db.query(`SELECT data, triage_state::text AS triage FROM register_records WHERE register_key = 'issues' AND site_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.site.id])).rows[0] as
    | { data: Record<string, unknown>; triage: string | null }
    | undefined;
const recordCount = async () => Number((await db.query(`SELECT count(*) AS n FROM register_records WHERE register_key = 'issues' AND site_id = $1`, [t.site.id])).rows[0].n);

describe('public intake form: security (batch 5 gap review, 0.15.9542)', () => {
  it('the managers side needs a session, and a made-up or malformed token answers the one 404', async () => {
    const anon = new Api(app);
    expect((await anon.call('get', '/intake-forms')).status).toBe(401);
    for (const bad of ['a'.repeat(43), 'not-a-token', '../../etc/passwd'.padEnd(43, 'x')]) {
      const g = await anon.call('get', `/public/intake/${encodeURIComponent(bad)}`);
      expect(g.status).toBe(404);
      expect(g.body.code).toBe('not_found');
      const p = await anon.call('post', `/public/intake/${encodeURIComponent(bad)}`, { values: VALUES });
      expect(p.status).toBe(404);
      expect(p.body.code).toBe('not_found');
    }
  });

  it('the form answer names only the page texts and the asked fields, never the site, the register or the owner', async () => {
    const f = await makeForm();
    const anon = new Api(app);
    const res = await anon.call('get', `/public/intake/${f.token}`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['ask_contact', 'fields', 'intro_ar', 'intro_en', 'name']);
    expect((res.body.fields as { code: string }[]).map((x) => x.code).sort()).toEqual([...FIELDS].sort());
    expect(JSON.stringify(res.body)).not.toContain(t.site.id);
    expect(JSON.stringify(res.body)).not.toContain(t.entry.user.id);
  });

  it('writes only the asked fields, as a pending triage record; an injected field is dropped', async () => {
    const f = await makeForm();
    const anon = new Api(app);
    const res = await anon.call('post', `/public/intake/${f.token}`, { values: { ...VALUES, admin_note: 'injected', owner_user: t.entry.user.id } });
    expect(res.status).toBe(201);
    const rec = await lastRecord();
    expect(rec?.data.pending_issue).toBe(VALUES.pending_issue);
    expect(rec?.data.admin_note).toBeUndefined();
    expect(rec?.data.owner_user).toBeUndefined();
    expect(rec?.triage).toBe('pending');
  });

  it('refuses markup in a text field (422) and writes nothing', async () => {
    const f = await makeForm();
    const before = await recordCount();
    const anon = new Api(app);
    const res = await anon.call('post', `/public/intake/${f.token}`, { values: { ...VALUES, pending_issue: '<b>x</b>' } });
    expect(res.status).toBe(422);
    expect((res.body.errors as { code: string }[])[0]?.code).toBe('markup_not_allowed');
    expect(await recordCount()).toBe(before);
  });

  it('the honeypot answers 201 and writes nothing', async () => {
    const f = await makeForm();
    const before = await recordCount();
    const anon = new Api(app);
    const res = await anon.call('post', `/public/intake/${f.token}`, { values: VALUES, website: 'http://spam.example' });
    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(await recordCount()).toBe(before);
  });

  it('a replaced link and an expired form answer the same 404 as a made-up one', async () => {
    const f = await makeForm({ expires_at: new Date(Date.now() - 60_000).toISOString() });
    const anon = new Api(app);
    expect((await anon.call('get', `/public/intake/${f.token}`)).status).toBe(404);
    const g = await makeForm();
    const rep = await t.entry.api.call('post', `/intake-forms/${g.id}/replace-link`, {}, { 'if-match': String(g.version) });
    expect(rep.status).toBe(200);
    expect((await anon.call('get', `/public/intake/${g.token}`)).status).toBe(404);
    expect((await anon.call('post', `/public/intake/${g.token}`, { values: VALUES })).status).toBe(404);
  });

  it('the per-IP submit limit answers 429 once it is spent (last: it burns the allowance of this app instance)', async () => {
    const f = await makeForm();
    const anon = new Api(app);
    let hit429 = 0;
    for (let i = 0; i < 15 && hit429 === 0; i++) {
      const res = await anon.call('post', `/public/intake/${f.token}`, { values: VALUES });
      if (res.status === 429) hit429 = res.status;
      else expect(res.status).toBe(201);
    }
    expect(hit429).toBe(429);
  });
});
