import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, grantProfile, loggedIn, makeAdmin, makeUser, startApp, superDb, TestUser } from './helpers';

/**
 * N-140 "Ask" stage A (migration 3210, contract 0.15.3210): the deterministic read-only assistant behind ask.features,
 * OFF by default. The door follows the guarded-settings shape (admin, reason, If-Match, audit); the engine resolves a
 * question onto an existing read path and audits every answered question to the system log.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const ASK_ON = { enabled: true, tier: 'deterministic', audit_all: true, confirm_query: true };
const askOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'ask.features'`, [JSON.stringify({ ...ASK_ON, ...over })]);
const askOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'ask.features'`);

async function pair(): Promise<{ u: TestUser; uApi: Api; admin: TestUser; aApi: Api }> {
  const u = await makeUser(db, { assigned: true });
  await grantProfile(db, u.id, [['dashboard', 'view'], ['sites', 'view']]);
  const admin = await makeAdmin(db);
  return { u, uApi: await loggedIn(app, u), admin, aApi: await loggedIn(app, admin) };
}

describe('Ask (N-140 stage A)', () => {
  it('is off by default: asking is refused with 403, the features read shows enabled false', async () => {
    await askOff();
    const { uApi } = await pair();
    const f = await uApi.call('get', '/ask/features');
    expect(f.status).toBe(200);
    expect(f.body.enabled).toBe(false);
    const r = await uApi.call('post', '/ask', { question: 'how is the project doing' });
    expect(r.status).toBe(403);
  });

  it('the settings door needs an admin, a reason and If-Match, and audits the change', async () => {
    const { uApi, aApi, admin } = await pair();
    const g = await aApi.call('get', '/settings/ask-features');
    expect(g.status).toBe(200);
    expect(g.body.enabled).toBe(false);
    expect(g.body.version).toBeGreaterThan(0);
    const notAdmin = await uApi.call('put', '/settings/ask-features', { enabled: true, reason: 'try' }, { 'If-Match': `"${g.body.version}"` });
    expect(notAdmin.status).toBe(403);
    const noReason = await aApi.call('put', '/settings/ask-features', { enabled: true }, { 'If-Match': `"${g.body.version}"` });
    expect(noReason.status).toBe(422);
    const stale = await aApi.call('put', '/settings/ask-features', { enabled: true, reason: 'turn it on' }, { 'If-Match': '"999999"' });
    expect(stale.status).toBe(412);
    const ok = await aApi.call('put', '/settings/ask-features', { enabled: true, reason: 'turn it on' }, { 'If-Match': `"${g.body.version}"` });
    expect(ok.status).toBe(200);
    expect(ok.body.enabled).toBe(true);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'ask_features_update' AND entity_id = 'ask.features' AND actor_id = $1`, [admin.id]);
    expect(audit.rows[0]!.n).toBeGreaterThan(0);
    const bad = await aApi.call('put', '/settings/ask-features', { tier: 'cloud', reason: 'bad tier' }, { 'If-Match': `"${ok.body.version}"` });
    expect(bad.status).toBe(422);
    const caps = await aApi.call('put', '/settings/ask-features', { max_question_chars: 500, daily_questions_per_user: 7, require_citations: false, answer_language: 'ar', reason: 'caps' }, { 'If-Match': `"${ok.body.version}"` });
    expect(caps.status).toBe(200);
    expect(caps.body.max_question_chars).toBe(500);
    expect(caps.body.daily_questions_per_user).toBe(7);
    expect(caps.body.require_citations).toBe(false);
    expect(caps.body.answer_language).toBe('ar');
    await askOff();
  });

  it('answers a KPI question from the catalogue as the caller, and writes the system-log audit line', async () => {
    await askOn();
    const { u, uApi } = await pair();
    const r = await uApi.call('post', '/ask', { question: 'how is the project doing? show me the KPIs' });
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('kpi');
    expect(r.body.resolved.engine).toBe('kpi');
    expect(Array.isArray(r.body.kpis)).toBe(true);
    const log = await db.query(`SELECT count(*)::int AS n FROM system_log WHERE message = 'ask_query' AND user_id = $1`, [u.id]);
    expect(log.rows[0]!.n).toBeGreaterThan(0);
  });

  it('an unknown question answers none with hints, never a made-up answer', async () => {
    await askOn({ audit_all: false });
    const { uApi } = await pair();
    const r = await uApi.call('post', '/ask', { question: '??' });
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('none');
    expect(Array.isArray(r.body.hints)).toBe(true);
  });

  it('validates the question (422) and keeps search terms on the search engine', async () => {
    await askOn();
    const { uApi } = await pair();
    expect((await uApi.call('post', '/ask', { question: 'x' })).status).toBe(422);
    const r = await uApi.call('post', '/ask', { question: 'find GM117' });
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('search');
    expect(r.body.resolved.term).toBe('GM117');
  });

  it('counts sites through the filter catalogue, as the caller (plan item 1)', async () => {
    await askOn();
    const { uApi } = await pair();
    const code = `ASK${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
    await db.query(
      `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, scope_tower_erection, updated_at)
       VALUES ($1, $2, $3, 6, $4, 'new_build', 'in_progress', 'yes', now())`,
      [code, `OWN-${code}`, `Site ${code}`, wf.rows[0].id],
    );
    const r = await uApi.call('post', '/ask', { question: 'how many sites are in progress in region 6?' });
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('count');
    expect(r.body.resolved.conditions).toEqual([
      { field: 'region_id', operator: 'is', value: '6' },
      { field: 'overall_status', operator: 'is', value: 'in_progress' },
    ]);
    expect(r.body.count.screen).toBe('sites');
    expect(r.body.count.total).toBeGreaterThan(0);
    expect(r.body.count.sample[0]?.href).toMatch(/^\/sites\//);
  });

  it('runs the on-demand checks of the alerts strip (plan item 4), never a made-up list', async () => {
    await askOn();
    const { uApi } = await pair();
    const r = await uApi.call('post', '/ask', { question: 'what looks wrong this week?' });
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('check');
    expect(Array.isArray(r.body.checks)).toBe(true);
    for (const c of r.body.checks) expect(c.href).toBeTruthy();
  });
});

describe('Ask stage B (local model via AI, migrations 3220/3240)', () => {
  const MODEL_ON = { tier: 'local_model' };

  it('the door takes tier local_model with no Ask-side endpoint (3240: via AI only) and drops a sent endpoint', async () => {
    await askOff();
    const { aApi } = await pair();
    const g = await aApi.call('get', '/settings/ask-features');
    const ok = await aApi.call('put', '/settings/ask-features', { enabled: true, tier: 'local_model', model_endpoint: 'https://llm.internal/ask', reason: 'via ai' }, { 'If-Match': `"${g.body.version}"` });
    expect(ok.status).toBe(200);
    expect(ok.body.model_endpoint).toBeUndefined();
    expect(ok.body.extensions.multi_step.enabled).toBe(false);
    await askOff();
  });

  it('a confirmed generated query validates against the catalogue and executes as the caller', async () => {
    await askOn(MODEL_ON);
    const { uApi } = await pair();
    const code = `ASKB${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
    await db.query(
      `INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, delivery_scenario, overall_status, scope_tower_erection, updated_at)
       VALUES ($1, $2, $3, 6, $4, 'new_build', 'in_progress', 'yes', now())`,
      [code, `OWN-${code}`, `Site ${code}`, wf.rows[0].id],
    );
    const r = await uApi.call('post', '/ask', {
      question: 'sites in progress in region six',
      confirmed: { screen: 'sites', filter: { op: 'and', items: [{ field: 'region_id', operator: 'is', value: '6' }, { field: 'overall_status', operator: 'is', value: 'in_progress' }] }, note: 'Sites in progress, region 6' },
    });
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('model');
    expect(r.body.count.screen).toBe('sites');
    expect(r.body.count.total).toBeGreaterThan(0);
  });

  it('a confirmed query that fails the catalogue validation answers 422', async () => {
    await askOn(MODEL_ON);
    const { uApi } = await pair();
    const r = await uApi.call('post', '/ask', { question: 'anything', confirmed: { screen: 'sites', filter: { op: 'and', items: [{ field: 'no_such_field', operator: 'is', value: 'x' }] } } });
    expect(r.status).toBe(422);
  });

  it('an unavailable AI engine answers the deterministic none, never a made-up answer', async () => {
    await askOn(MODEL_ON);
    const { uApi } = await pair();
    const r = await uApi.call('post', '/ask', { question: '??' });
    // Items 130-139: a closed model gate (privacy local_only default with no
    // local provider here) is the sourced deterministic 'none' answer on
    // every door, can_execute=false, no model called -- not a bare 503.
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.engine).toBe('none');
    expect(r.body.can_execute).toBe(false);
  });

  it('tier local_model with the AI engine unavailable answers the deterministic none', async () => {
    await askOn({ tier: 'local_model' });
    const { uApi } = await pair();
    const r = await uApi.call('post', '/ask', { question: '??' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.engine).toBe('none');
    expect(r.body.can_execute).toBe(false);
    await askOff();
  });
});

describe('Ask extensions (migration 3240, off by default)', () => {
  it('refuses while the extension is off, then glossary/report/convert run while on', async () => {
    await askOn();
    const { aApi, uApi } = await pair();
    const off = await uApi.call('post', '/ask/extensions', { action: 'glossary', question: 'VSWR at the site' });
    expect(off.status).toBe(403);
    const g = await aApi.call('get', '/settings/ask-features');
    const ext = { ...g.body.extensions, glossary: { ...g.body.extensions.glossary, enabled: true, custom_terms: [] }, report_from_chat: { enabled: true, formats: ['markdown'] }, convert: { ...g.body.extensions.convert, enabled: true, targets: ['task'] } };
    const on = await aApi.call('put', '/settings/ask-features', { extensions: ext, reason: 'extensions on' }, { 'If-Match': `"${g.body.version}"` });
    expect(on.status).toBe(200);
    const gloss = await uApi.call('post', '/ask/extensions', { action: 'glossary', question: 'VSWR at الموقع' });
    expect(gloss.status).toBe(200);
    expect(gloss.body.matches.map((m: { term: string }) => m.term)).toContain('VSWR');
    const report = await uApi.call('post', '/ask/extensions', { action: 'report_from_chat', question: 'q?', answer: 'a', format: 'markdown' });
    expect(report.body.report).toContain('# q?');
    const conv = await uApi.call('post', '/ask/extensions', { action: 'convert', target: 'task', question: 'Fix VSWR', answer: 'do it' });
    expect(conv.body.proposal).toMatchObject({ target: 'task', status: 'draft', requires_confirmation: true });
    await askOff();
  });
});

describe('Ask stage C (anomaly digest, migration 3230)', () => {
  it('digests the caller\'s own alert-rule notifications, grouped per rule title', async () => {
    await askOn();
    const { u, uApi } = await pair();
    const other = await makeUser(db, { assigned: true });
    await db.query(
      `INSERT INTO notifications (user_id, channel, kind, title, body) VALUES
       ($1, 'in_app', 'alert_rule', 'Weekly status missing', 'Region 6 has no weekly status'),
       ($1, 'in_app', 'alert_rule', 'Weekly status missing', 'Region 7 has no weekly status'),
       ($1, 'in_app', 'assigned', 'A task for you', 'not an alert'),
       ($2, 'in_app', 'alert_rule', 'Idle records', 'someone else''s alert')`,
      [u.id, other.id],
    );
    const r = await uApi.call('post', '/ask', { question: 'what happened this week?' });
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('digest');
    expect(r.body.digest.days).toBe(7);
    expect(r.body.digest.total).toBe(2);
    expect(r.body.digest.items).toHaveLength(1);
    expect(r.body.digest.items[0].title).toBe('Weekly status missing');
    expect(r.body.digest.items[0].fires).toBe(2);
    expect(Array.isArray(r.body.checks)).toBe(true);
  });

  it('an empty digest says so, never a made-up list', async () => {
    await askOn();
    const { uApi } = await pair();
    const r = await uApi.call('post', '/ask', { question: 'ملخص التنبيهات' });
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('digest');
    expect(r.body.digest.total).toBe(0);
    expect(r.body.digest.items).toHaveLength(0);
  });
});
