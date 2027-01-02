import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, beginAs, startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, plainAdmin, type Actor } from './wf-helpers';

/**
 * AI features of the intelligence center (R1-11, A1..A5; contract 0.15.11721, migrations 1670 and 11721; re-founded on Report Center 11720). Every call runs through the AI door and every output gets a full audit row; a human must
 * confirm generated content before it is sent; the kill switch stops every endpoint. The PMO-09 dictionary
 * is on this stack, so the metric-grounded paths answer from system data (cited summary, band scan,
 * variance explanation). The suite puts both settings back.
 */
// Undefined until beforeAll assigns them: if beforeAll fails, afterAll must not mask the root cause
// with a TypeError on an unassigned handle (the AIR database was never registered in global-setup,
// so startApp/superDbFor('AIR') failed and afterAll threw reading 'query' of undefined).
let app: NestExpressApplication | undefined;
let db: PgClient | undefined;
let server: Server | undefined;

const AI_OFF = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, report_summary: false, report_anomaly: false, report_variance: false, report_nl_query: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };
const REPORT_AI_OFF = { kill_switch: false, require_confirmation: true, summary_max_chars: 4000, anomaly_bands: {} };

const setAiCfg = (cfg: unknown) =>
  db!.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ai.config'`, [JSON.stringify(cfg)]);
const setReportAiCfg = (cfg: unknown) =>
  db!.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'reports.ai'`, [JSON.stringify(cfg)]);

const makeView = async (ownerId: string, name: string): Promise<string> => {
  const view = await db!.query(
    `INSERT INTO saved_views (owner_id, screen_key, name, filters, columns, created_by, updated_by)
     VALUES ($1, 'register-issues', $2, '{}'::jsonb, '{}'::jsonb, $1, $1) RETURNING id`,
    [ownerId, name],
  );
  return view.rows[0].id as string;
};

// The preview runs the ready report under the caller's own rights (dashboard for the
// site portfolio, issues for the issues overview) and saving a conversation needs the
// separate reports draft permission; the anomaly scan and the settings door are
// System Admin / delegation doors (calc_require_admin), so the admin is a plain admin.
const aiUser = async (regions: number[] = [5]): Promise<Actor> =>
  actor(app!, db!, { level: 'view', grants: [...G('ai', 'view'), ...G('reports', 'view', 'draft'), ...G('sites', 'view'), ...G('dashboard', 'view'), ...G('issues', 'view'), ...G('quality', 'view')], regions, modules: null });
const aiAdmin = async (): Promise<Actor> => plainAdmin(app!, db!);

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AIR as string });
  db = await superDbFor('AIR');
  const srv = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'text/event-stream');
      res.end('data: {"choices":[{"delta":{"content":"generated answer"}}]}\n\ndata: [DONE]\n\n');
    });
  });
  server = srv;
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`;
  const cfg = { ...AI_OFF, access: 'read', features: { ...AI_OFF.features, report_summary: true, report_anomaly: true, report_variance: true, report_nl_query: true }, providers: { ...AI_OFF.providers, local: { endpoint_url: url, models: ['test-model'], default_model: 'test-model', timeout_ms: 30000 } } };
  await setAiCfg(cfg);
  await setReportAiCfg(REPORT_AI_OFF);
});

afterAll(async () => {
  // Each handle is guarded on its own: a beforeAll failure part-way through still cleans up what was
  // opened and never replaces the real beforeAll error with an afterAll TypeError.
  if (db) {
    await db.query(`DELETE FROM report_conversation_turns`).catch(() => undefined);
    await db.query(`DELETE FROM report_conversations`).catch(() => undefined);
    await db.query(`DELETE FROM report_ai_anomalies`).catch(() => undefined);
    await db.query(`DELETE FROM report_ai_outputs`).catch(() => undefined);
    await db.query(`DELETE FROM ai_calls`).catch(() => undefined);
    await db.query(`DELETE FROM saved_views WHERE screen_key = 'register-issues' AND name LIKE 'Report AI test%'`).catch(() => undefined);
    await setAiCfg(AI_OFF).catch(() => undefined);
    await setReportAiCfg(REPORT_AI_OFF).catch(() => undefined);
  }
  if (server) await new Promise((r) => server!.close(r));
  if (db) await db.end().catch(() => undefined);
  if (app) await app.close();
});

describe('report AI and conversation (11721)', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app!).raw('get', '/reports/ai/outputs')).status).toBe(401);
  });

  it('A1: natural-language query previews through 11720 with citations and Ask presence', async () => {
    const a = await aiUser();
    const res = await a.api.call('post', '/reports/ai/ask', { question: 'Sites by state last 30 days', report_key: 'site_portfolio', lang: 'en' });
    expect(res.status).toBe(200);
    expect(res.body.text).toContain('[c1]');
    expect(res.body.preview.citations.length).toBeGreaterThan(0);
    expect(res.body.preview.plan.executed).toBe(true);
    expect(res.body.ask_presence).toMatchObject({ visible: true, non_blocking: true });
    const outs = await a.api.call('get', '/reports/ai/outputs');
    const row = outs.body.items.find((x: { feature: string }) => x.feature === 'report_nl_query');
    expect(row).toMatchObject({ status: 'delivered', grounding: 'system_data_only' });
  });

  it('conversation keeps structured state, clarifies correct-the-number, and saves a versioned definition', async () => {
    const a = await aiUser();
    const made = await a.api.call('post', '/reports/ai/conversations', { report_key: 'site_portfolio', message: 'Issues by state last 30 days', lang: 'en' });
    expect(made.status).toBe(200);
    expect(made.body.definition).toMatchObject({ report_key: 'issues_overview', group_by: 'state' });
    expect(made.body.preview.citations.length).toBeGreaterThan(0);
    const id = made.body.id as string;
    const ambiguous = await a.api.call('post', `/reports/ai/conversations/${id}/turns`, { message: 'صحح الرقم', lang: 'ar' });
    expect(ambiguous.status).toBe(200);
    expect(ambiguous.body.clarifications[0].code).toBe('report_or_data');
    expect(ambiguous.body.definition).toEqual(made.body.definition);
    const saved = await a.api.call('post', `/reports/ai/conversations/${id}/save`, { name: 'Issues conversation', shared: false });
    expect(saved.status).toBe(200);
    expect(saved.body.saved.version).toBeGreaterThanOrEqual(1);
  });

  it('A2: executive summary is a draft grounded on dictionary values', async () => {
    const a = await aiUser();
    const viewId = await makeView(a.user.id, 'Report AI test summary');
    const res = await a.api.call('post', '/reports/ai/summary', { report_view_id: viewId, metric_keys: ['sites_active'] });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('draft');
    expect(res.body.grounding).toBe('system_data_only');
    expect(res.body.citations.length).toBeGreaterThan(0);
    // PLAN14-07: a citation proves the authority/period it was read under — never an empty scope.
    expect(res.body.citations[0].scope).toEqual({ region_id: null, as_of: null });
    expect(res.body.citations[0].definition_version === null || typeof res.body.citations[0].definition_version === 'number').toBe(true);
    expect(res.body.text).toBe('generated answer');
    const one = await a.api.call('get', `/reports/ai/outputs/${res.body.output_id}`);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ feature: 'report_summary', status: 'draft' });
  });

  it('a draft cannot be sent: a human confirms first, then sending works', async () => {
    const a = await aiUser();
    const viewId = await makeView(a.user.id, 'Report AI test confirm');
    const made = await a.api.call('post', '/reports/ai/summary', { report_view_id: viewId });
    const id = made.body.output_id as string;
    const refused = await a.api.call('post', `/reports/ai/outputs/${id}/send`, { reason: 'send without confirming' });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(refused.body)).toMatch(/invalid_transition/);
    const confirmed = await a.api.call('post', `/reports/ai/outputs/${id}/confirm`, { reason: 'read and approved' });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe('confirmed');
    const sent = await a.api.call('post', `/reports/ai/outputs/${id}/send`, { reason: 'into the weekly pack' });
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('sent');
  });

  it('another reports user cannot confirm, send or discard an output they did not create', async () => {
    const owner = await aiUser();
    const other = await aiUser();
    const viewId = await makeView(owner.user.id, 'Report AI test isolation');
    const made = await owner.api.call('post', '/reports/ai/summary', { report_view_id: viewId });
    const id = made.body.output_id as string;
    for (const action of ['confirm', 'send', 'discard']) {
      const refused = await other.api.call('post', `/reports/ai/outputs/${id}/${action}`, { reason: 'not my output' });
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(refused.body)).toMatch(/not_found/);
    }
    const stillDraft = await owner.api.call('get', `/reports/ai/outputs/${id}`);
    expect(stillDraft.body.status).toBe('draft');
    const confirmed = await owner.api.call('post', `/reports/ai/outputs/${id}/confirm`, { reason: 'read and approved' });
    expect(confirmed.status).toBe(200);
    const otherSend = await other.api.call('post', `/reports/ai/outputs/${id}/send`, { reason: 'not my output' });
    expect(otherSend.status).toBeGreaterThanOrEqual(400);
    const admin = await aiAdmin();
    const adminSent = await admin.api.call('post', `/reports/ai/outputs/${id}/send`, { reason: 'system admin sends' });
    expect(adminSent.status).toBe(200);
    expect(adminSent.body.status).toBe('sent');
  });

  it('A5: the kill switch stops every report AI endpoint at once', async () => {
    const a = await aiUser();
    await setReportAiCfg({ ...REPORT_AI_OFF, kill_switch: true });
    const res = await a.api.call('post', '/reports/ai/ask', { question: 'Sites by state', report_key: 'site_portfolio', lang: 'en' });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toMatch(/action_forbidden/);
    await setReportAiCfg(REPORT_AI_OFF);
    const ok = await a.api.call('post', '/reports/ai/ask', { question: 'Sites by state', report_key: 'site_portfolio', lang: 'en' });
    expect(ok.status).toBe(200);
  });

  it('A3: the scan checks banded dictionary metrics, and no_bands without bands', async () => {
    const admin = await aiAdmin();
    const user = await aiUser();
    expect((await user.api.call('post', '/reports/ai/anomaly-scan', {})).status).toBe(403);
    const noBands = await admin.api.call('post', '/reports/ai/anomaly-scan', {});
    expect(noBands.status).toBe(200);
    expect(noBands.body.status).toBe('no_bands');
    await setReportAiCfg({ ...REPORT_AI_OFF, anomaly_bands: { sites_active: { low: 0, high: 100000, severity: 'warning' } } });
    const scanned = await admin.api.call('post', '/reports/ai/anomaly-scan', {});
    expect(scanned.status).toBe(200);
    expect(scanned.body.status).toBe('ok');
    expect(scanned.body.checked).toBe(1);
    expect(scanned.body.anomalies).toEqual([]);
    await setReportAiCfg(REPORT_AI_OFF);
  });

  it('A4: variance explainer answers from the dictionary metric', async () => {
    const a = await aiUser();
    const res = await a.api.call('post', '/reports/ai/variance', { metric_key: 'sites_active' });
    expect(res.status).toBe(200);
    expect(res.body.value.key).toBe('sites_active');
    expect(res.body.citations.length).toBeGreaterThan(0);
    expect(res.body.citations[0].scope).toEqual({ region_id: null, as_of: null });
    expect(res.body.text).toBe('generated answer');
  });

  it('non-empty region/as_of narrow the dictionary read at the gate and in summary/variance', async () => {
    // sites_active is a direct count (9649): region_id filters the counted sites on top of the
    // caller's dashboard regions, and as_of is the date the value is read under, echoed back by
    // pmo_metric_value. Counts are differential: the shared test database may already hold sites.
    const a = await aiUser([5, 6]);
    const asOf = '2026-12-01';
    const otherAsOf = '2026-11-01';
    const gateDb = new PgClient({ connectionString: process.env.TEST_DATABASE_URL_AIR as string });
    await gateDb.connect();
    const seeded: string[] = [];
    try {
      await gateDb.query('BEGIN');
      await beginAs(gateDb, a.user.id);
      const gate = async (region: number, date: string) => {
        const r = await gateDb.query(
          `SELECT report_ai_metric_values(ARRAY['sites_active'], $1::int, $2::date) AS r`, [region, date]);
        return (r.rows[0].r as { key: string; value: number; denominator: number; as_of: string }[])[0]!;
      };
      const base5 = await gate(5, asOf);
      const base6 = await gate(6, asOf);
      for (let i = 0; i < 2; i += 1) seeded.push((await makeSite(db!, 5)).id);
      for (let i = 0; i < 3; i += 1) seeded.push((await makeSite(db!, 6)).id);
      const after5 = await gate(5, asOf);
      const after6 = await gate(6, asOf);
      expect(after5).toMatchObject({ key: 'sites_active', value: base5.value + 2, denominator: base5.denominator + 2, as_of: asOf });
      expect(after6).toMatchObject({ key: 'sites_active', value: base6.value + 3, denominator: base6.denominator + 3, as_of: asOf });
      // The gate passes region/as_of through unchanged to the dictionary door.
      const direct = await gateDb.query(`SELECT pmo_metric_value('sites_active', $1::int, $2::date) AS r`, [5, asOf]);
      expect(direct.rows[0].r).toMatchObject({ value: after5.value, denominator: after5.denominator, as_of: asOf });
      const otherDate = await gate(5, otherAsOf);
      expect(otherDate.as_of).toBe(otherAsOf);
      expect(otherDate.value).toBe(after5.value);
      await gateDb.query('ROLLBACK');

      const variance = await a.api.call('post', '/reports/ai/variance', { metric_key: 'sites_active', region_id: 5, as_of: asOf });
      expect(variance.status).toBe(200);
      expect(variance.body.value.value).toBe(after5.value);
      expect(variance.body.citations[0].value).toBe(after5.value);
      expect(variance.body.citations[0].scope).toEqual({ region_id: 5, as_of: asOf });
      expect(variance.body.citations[0].period.as_of).toBe(asOf);

      const viewId = await makeView(a.user.id, 'Report AI test region as-of');
      const summary = await a.api.call('post', '/reports/ai/summary', { report_view_id: viewId, metric_keys: ['sites_active'], region_id: 6, as_of: otherAsOf });
      expect(summary.status).toBe(200);
      expect(summary.body.citations[0].value).toBe(after6.value);
      expect(summary.body.citations[0].scope).toEqual({ region_id: 6, as_of: otherAsOf });
      expect(summary.body.citations[0].period.as_of).toBe(otherAsOf);

      // A caller whose dashboard regions exclude region 6 gets a truthful 0 there, never its value.
      const restricted = await aiUser([5]);
      const leak = await restricted.api.call('post', '/reports/ai/variance', { metric_key: 'sites_active', region_id: 6, as_of: asOf });
      expect(leak.status).toBe(200);
      expect(leak.body.value.value).toBe(0);
      expect(leak.body.citations[0].scope).toEqual({ region_id: 6, as_of: asOf });
    } finally {
      await gateDb.query('ROLLBACK').catch(() => undefined);
      await gateDb.end().catch(() => undefined);
      if (seeded.length) await db!.query('DELETE FROM sites WHERE id = ANY($1::uuid[])', [seeded]).catch(() => undefined);
    }
  });

  it('A5: the settings round-trip with reason and If-Match', async () => {
    const admin = await aiAdmin();
    const cur = await admin.api.call('get', '/reports/ai/settings');
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ kill_switch: false, require_confirmation: true, summary_max_chars: 4000 });
    const saved = await admin.api.call('put', '/reports/ai/settings', { ...REPORT_AI_OFF, summary_max_chars: 8000, reason: 'longer summaries' }, { 'If-Match': String(cur.headers.etag) });
    expect(saved.status).toBe(200);
    expect(saved.body.summary_max_chars).toBe(8000);
    await setReportAiCfg(REPORT_AI_OFF);
  });
});
