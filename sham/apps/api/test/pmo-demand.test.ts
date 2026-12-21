import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb, type Api } from './helpers';
import { actor, makeSite } from './wf-helpers';
import type { Site } from './wf-helpers';

/** PMO-02 (migration 9612): demand intake, weighted scoring, funding decisions with a ceiling, and funding scenarios. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  // pmo.type is a shared settings key in the one test database: serialize with the
  // other suites that write it (pmo-type, pmo-stage-gates).
  await db.query('SELECT pg_advisory_lock(386501)');
}, 600000);
afterAll(async () => {
  await app.close();
  await db.query('SELECT pg_advisory_unlock(386501)');
  await db.end();
});

async function admin() {
  const u = await makeAdmin(db);
  const api = await loggedIn(app, u);
  expect((await api.stepUp(u.password)).status).toBe(200);
  return { u, api };
}
const find = (rows: { id: string }[], id: string) => rows.find((r) => r.id === id) as Record<string, unknown> | undefined;
const site = (): Promise<Site> => makeSite(db, 5, { prefix: 'PMO02' });
const REASON = 'reviewed against the portfolio plan';

async function settingsOf(api: Api) {
  const cur = await api.call('get', '/settings/pmo-demand');
  expect(cur.status).toBe(200);
  const body = cur.body as { version: number; pmo_type: string; scoring_criteria: { code: string; label_en: string; label_ar: string | null; weight: number }[]; funding_ceiling: number | null };
  // the PUT body carries no version key (the strict schema refuses it); the version travels as If-Match
  const { version, ...data } = body;
  return { version, data };
}

describe('pmo demand settings', () => {
  it('starts with five criteria whose weights add to 100, and refuses weights that do not add to 100', async () => {
    const ad = await admin();
    const { version, data: cur } = await settingsOf(ad.api);
    expect(cur.pmo_type).toBe('controlling');
    expect(cur.scoring_criteria).toHaveLength(5);
    expect(cur.scoring_criteria.reduce((n, c) => n + c.weight, 0)).toBe(100);
    const bad = { ...cur, scoring_criteria: cur.scoring_criteria.map((c, i) => ({ ...c, weight: i === 0 ? c.weight + 1 : c.weight })), reason: REASON };
    expect((await ad.api.call('put', '/settings/pmo-demand', bad, { 'If-Match': `"${version}"` })).status).toBe(422);
    const ok = await ad.api.call('put', '/settings/pmo-demand', { ...cur, reason: REASON }, { 'If-Match': `"${version}"` });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(version + 1);
    expect((await ad.api.call('put', '/settings/pmo-demand', { ...cur, reason: REASON }, { 'If-Match': `"${version}"` })).status).toBe(412);
    // CG-07: the type is read live from the pmo.type setting (PMO-13, #3865); a save carrying a
    // different type is refused instead of storing a dead copy in pmo.demand
    await db.query(
      `INSERT INTO settings (key, value, description, updated_at) VALUES ('pmo.type', '"strategic"'::jsonb, 'PMO-02 CG-07 test', now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    );
    const live = await settingsOf(ad.api);
    expect(live.data.pmo_type).toBe('strategic');
    expect((await ad.api.call('put', '/settings/pmo-demand', { ...live.data, pmo_type: 'controlling', reason: REASON }, { 'If-Match': `"${live.version}"` })).status).toBe(422);
    expect((await ad.api.call('put', '/settings/pmo-demand', { ...live.data, reason: REASON }, { 'If-Match': `"${live.version}"` })).status).toBe(200);
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ('pmo.type', '"controlling"'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`); // restore the #3865 seed, never delete it
    const back = await settingsOf(ad.api);
    expect((await ad.api.call('put', '/settings/pmo-demand', { ...back.data, pmo_type: 'controlling', reason: REASON }, { 'If-Match': `"${back.version}"` })).status).toBe(200);
  });
});

describe('pmo demand intake', () => {
  it('a signed-in user submits for a site, sees only their own in mine=1, and withdraws it', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const s = await site();
    expect((await a.api.call('post', '/pmo-demands', { title: 'New tower', site_id: '00000000-0000-0000-0000-000000000000', requested_amount: 100 })).status).toBe(422);
    const made = await a.api.call('post', '/pmo-demands', { title: 'New tower', description: 'A new site build.', site_id: s.id, requested_amount: 1000 });
    expect(made.status).toBe(201);
    expect(made.body.code).toMatch(/^PMO-D-\d{4}$/);
    expect(made.body.status).toBe('submitted');
    expect((await a.api.call('get', '/pmo-demands')).status).toBe(403);
    const mine = await a.api.call('get', '/pmo-demands?mine=1');
    expect(find(mine.body.items, made.body.id)?.status).toBe('submitted');
    const own = await a.api.call('get', `/pmo-demands/${made.body.id}`);
    expect(own.status).toBe(200);
    expect(own.body.scores).toEqual([]);
    expect((await a.api.call('post', `/pmo-demands/${made.body.id}/withdraw`, { reason: 'no longer needed' })).status).toBe(200);
    expect((await a.api.call('post', `/pmo-demands/${made.body.id}/withdraw`, { reason: 'again' })).status).toBeGreaterThanOrEqual(400);
    const ad = await admin();
    const list = await ad.api.call('get', '/pmo-demands?status=withdrawn');
    expect(find(list.body.items, made.body.id)?.status).toBe('withdrawn');
  });
});

describe('pmo demand scoring and decisions', () => {
  it('scores with the weighted total, refuses self-decisions, and enforces the funding ceiling', async () => {
    const ad = await admin();
    const decider = await admin(); // 9973: whoever scored a demand may not decide it
    const { data: cur } = await settingsOf(ad.api);
    const codes = cur.scoring_criteria.map((c) => c.code);
    const weights = new Map(cur.scoring_criteria.map((c) => [c.code, c.weight]));
    const requester = await actor(app, db, { grants: [['sites', 'view']] });
    const s = await site();
    const made = await requester.api.call('post', '/pmo-demands', { title: 'Scored build', site_id: s.id, requested_amount: 1000 });
    expect(made.status).toBe(201);
    // a plain user may not score; a partial score is refused
    expect((await requester.api.call('post', `/pmo-demands/${made.body.id}/score`, { scores: [], reason: REASON }, { 'If-Match': '"1"' })).status).toBe(403);
    const partial = codes.slice(0, -1).map((code) => ({ criterion_code: code, score: 5 }));
    expect((await ad.api.call('post', `/pmo-demands/${made.body.id}/score`, { scores: partial, reason: REASON }, { 'If-Match': '"1"' })).status).toBe(422);
    // scores 5,4,3,2,1 over the criteria in settings order
    const values = [5, 4, 3, 2, 1];
    const full = codes.map((code, i) => ({ criterion_code: code, score: values[i]! }));
    const expected = Math.round(codes.reduce((n, code, i) => n + values[i]! * weights.get(code)!, 0) / 100 * 100) / 100;
    const scored = await ad.api.call('post', `/pmo-demands/${made.body.id}/score`, { scores: full, reason: REASON }, { 'If-Match': '"1"' });
    expect(scored.status).toBe(200);
    expect(scored.body.status).toBe('scored');
    expect(Number(scored.body.total_score)).toBe(expected);
    expect(scored.body.scores).toHaveLength(codes.length);
    // accept needs funding within the requested amount; defer and reject carry none
    expect((await decider.api.call('post', `/pmo-demands/${made.body.id}/decide`, { decision: 'accept', reason: REASON }, { 'If-Match': `"${scored.body.row_version}"` })).status).toBeGreaterThanOrEqual(400);
    expect((await decider.api.call('post', `/pmo-demands/${made.body.id}/decide`, { decision: 'accept', funding_amount: 1001, reason: REASON }, { 'If-Match': `"${scored.body.row_version}"` })).status).toBeGreaterThanOrEqual(400);
    expect((await decider.api.call('post', `/pmo-demands/${made.body.id}/decide`, { decision: 'defer', funding_amount: 10, reason: REASON }, { 'If-Match': `"${scored.body.row_version}"` })).status).toBeGreaterThanOrEqual(400);
    expect((await ad.api.call('post', `/pmo-demands/${made.body.id}/decide`, { decision: 'accept', funding_amount: 800, reason: REASON }, { 'If-Match': `"${scored.body.row_version}"` })).status).toBe(409); // the scorer may not decide (9973)
    const decided = await decider.api.call('post', `/pmo-demands/${made.body.id}/decide`, { decision: 'accept', funding_amount: 800, reason: REASON }, { 'If-Match': `"${scored.body.row_version}"` });
    expect(decided.status).toBe(200);
    expect(decided.body.status).toBe('accepted');
    expect(Number(decided.body.funding_amount)).toBe(800);
    expect(decided.body.decision_source).toBe('pmo_direct');
    const audit = await db.query(`SELECT count(*)::int AS c FROM audit_log WHERE entity_id = $1`, [made.body.id]);
    expect(audit.rows[0].c).toBeGreaterThan(0);
    // the ceiling: relative to everything already committed in the shared database,
    // a second accept of 300 breaks it and 200 fits exactly
    const committed = Number((await db.query(`SELECT coalesce(sum(funding_amount),0) AS s FROM pmo_demands WHERE status='accepted'`)).rows[0].s);
    const v = (await settingsOf(ad.api)).version;
    expect((await ad.api.call('put', '/settings/pmo-demand', { ...cur, funding_ceiling: committed + 200, reason: REASON }, { 'If-Match': `"${v}"` })).status).toBe(200);
    const second = await requester.api.call('post', '/pmo-demands', { title: 'Second build', site_id: s.id, requested_amount: 500 });
    expect(second.status).toBe(201);
    const scored2 = await ad.api.call('post', `/pmo-demands/${second.body.id}/score`, { scores: full, reason: REASON }, { 'If-Match': '"1"' });
    expect(scored2.status).toBe(200);
    expect((await decider.api.call('post', `/pmo-demands/${second.body.id}/decide`, { decision: 'accept', funding_amount: 300, reason: REASON }, { 'If-Match': `"${scored2.body.row_version}"` })).status).toBeGreaterThanOrEqual(400);
    const ok2 = await decider.api.call('post', `/pmo-demands/${second.body.id}/decide`, { decision: 'accept', funding_amount: 200, reason: REASON }, { 'If-Match': `"${scored2.body.row_version}"` });
    expect(ok2.status).toBe(200);
    // the requester may not decide an own demand, even as a System Admin
    const own = await ad.api.call('post', '/pmo-demands', { title: 'Own build', site_id: s.id, requested_amount: 10 });
    expect(own.status).toBe(201);
    expect((await ad.api.call('post', `/pmo-demands/${own.body.id}/score`, { scores: full, reason: REASON }, { 'If-Match': '"1"' })).status).toBeGreaterThanOrEqual(400); // the requester may not score an own demand (9973)
    const ownScored = await decider.api.call('post', `/pmo-demands/${own.body.id}/score`, { scores: full, reason: REASON }, { 'If-Match': '"1"' });
    expect(ownScored.status).toBe(200);
    expect((await ad.api.call('post', `/pmo-demands/${own.body.id}/decide`, { decision: 'reject', reason: REASON }, { 'If-Match': `"${ownScored.body.row_version}"` })).status).toBeGreaterThanOrEqual(400);
    // restore no ceiling so later suites are unaffected
    const v2 = (await settingsOf(ad.api)).version;
    expect((await ad.api.call('put', '/settings/pmo-demand', { ...cur, funding_ceiling: null, reason: 'ceiling check done' }, { 'If-Match': `"${v2}"` })).status).toBe(200);
  });
});

describe('pmo funding scenarios', () => {
  it('allocates scored demands in score order, runs out deterministically, and refuses a duplicate name', async () => {
    const ad = await admin();
    const requester = await actor(app, db, { grants: [['sites', 'view']] });
    const s = await site();
    const { data: cur } = await settingsOf(ad.api);
    const full = cur.scoring_criteria.map((c) => ({ criterion_code: c.code, score: 5 }));
    const low = cur.scoring_criteria.map((c) => ({ criterion_code: c.code, score: 1 }));
    const hi = await requester.api.call('post', '/pmo-demands', { title: 'High score', site_id: s.id, requested_amount: 400 });
    const lo = await requester.api.call('post', '/pmo-demands', { title: 'Low score', site_id: s.id, requested_amount: 400 });
    expect((await ad.api.call('post', `/pmo-demands/${hi.body.id}/score`, { scores: full, reason: REASON }, { 'If-Match': '"1"' })).status).toBe(200);
    expect((await ad.api.call('post', `/pmo-demands/${lo.body.id}/score`, { scores: low, reason: REASON }, { 'If-Match': '"1"' })).status).toBe(200);
    const name = `What-if ${Date.now()}`;
    const created = await ad.api.call('post', '/pmo-funding-scenarios', { name, funding_level: 1000000, reason: REASON });
    expect(created.status).toBe(200);
    expect((await ad.api.call('post', '/pmo-funding-scenarios', { name, funding_level: 600, reason: REASON })).status).toBeGreaterThanOrEqual(400);
    // a level that covers every scored demand: both are in, the higher score first
    const big = await ad.api.call('get', `/pmo-funding-scenarios/${created.body.id}`);
    expect(big.status).toBe(200);
    const bigLines = big.body.lines as { id: string; included: boolean }[];
    expect(bigLines.find((l) => l.id === hi.body.id)?.included).toBe(true);
    expect(bigLines.find((l) => l.id === lo.body.id)?.included).toBe(true);
    expect(bigLines.findIndex((l) => l.id === hi.body.id)).toBeLessThan(bigLines.findIndex((l) => l.id === lo.body.id));
    // a level of 1: no scored demand fits, so both are out (accepted demands stay committed)
    const tiny = await ad.api.call('post', '/pmo-funding-scenarios', { name: `${name} tiny`, funding_level: 1, reason: REASON });
    expect(tiny.status).toBe(200);
    const small = await ad.api.call('get', `/pmo-funding-scenarios/${tiny.body.id}`);
    expect(small.status).toBe(200);
    const smallLines = small.body.lines as { id: string; included: boolean; status: string }[];
    expect(smallLines.find((l) => l.id === hi.body.id)?.included).toBe(false);
    expect(smallLines.find((l) => l.id === lo.body.id)?.included).toBe(false);
    expect((await requester.api.call('get', '/pmo-funding-scenarios')).status).toBe(403);
    // updating a scenario needs If-Match and keeps the unique name
    const listed = await ad.api.call('get', '/pmo-funding-scenarios');
    const tinyRow = find(listed.body.items, tiny.body.id);
    expect(tinyRow).toBeTruthy();
    expect((await ad.api.call('post', '/pmo-funding-scenarios', { id: tiny.body.id, name: `${name} tiny`, funding_level: 2, reason: REASON })).status).toBe(428);
    const updated = await ad.api.call('post', '/pmo-funding-scenarios', { id: tiny.body.id, name: `${name} tiny`, funding_level: 2, reason: REASON }, { 'If-Match': `"${tinyRow!.row_version}"` });
    expect(updated.status).toBe(200);
    expect(Number(updated.body.funding_level)).toBe(2);
  });
});
