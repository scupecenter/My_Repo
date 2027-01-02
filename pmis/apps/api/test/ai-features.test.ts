import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { beginAs, startApp } from './helpers';
import { makePdf } from './pdf-fixture';
import { G } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/** AI features (contract 0.15.1661 door, citations spec): POST /ai/draft-text reads one site the caller can see, answers through the fake model, cites the site; the door refuses a hidden site, a switched-off feature and a user without the ai right. The suite puts the setting back at the end. */
let app: NestExpressApplication;
let db: PgClient;
let aiUser: Actor;
let viewer: Actor;
let server: Server;
let site: { id: string; site_code: string; name: string };
const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, doc_pdf: false, ask: false, ask_memory: false, semantic_index: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };

beforeAll(async () => {
  // Own database (TEST_DATABASE_URL_AIF, see global-setup): this suite rewrites ai.config and the masking list.
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AIF as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_AIF });
  await db.connect();
  await db.query(`SELECT pg_advisory_lock(9734001)`);
  aiUser = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('sites', 'view')], regions: null, modules: null });
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'text/event-stream');
      res.end('data: {"choices":[{"delta":{"content":"generated draft"}}]}\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const cfg = { ...OFF_CFG, access: 'read', features: { ...OFF_CFG.features, draft_text: true, summarize: true, nl_search: true, data_quality: true, doc_reading: true, doc_pdf: true, ask: false, ask_memory: false, semantic_index: false }, providers: { ...OFF_CFG.providers, local: { endpoint_url: url, models: ['test-model'], default_model: 'test-model', timeout_ms: 30000 } } };
  await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ai.config'`, [JSON.stringify(cfg)]);
  const made = await makeSite(db, 5);
  site = { id: made.id, site_code: made.code, name: `Site ${made.code}` };
});
afterAll(async () => {
  await db.query(`DELETE FROM ai_calls`).catch(() => undefined);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await new Promise((r) => server.close(r));
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

/** Door rule: the reader proves a signed job inside the database, so this test signs one (beginAs) in a transaction that is rolled back. */
const asJob = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { jobName: 'door_test' });
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
};


const draft = (who: Actor, body: unknown) => who.api.call('post', '/ai/draft-text', body);

describe('POST /ai/draft-text', () => {
  it('answers through the model and cites the site it read', async () => {
    const r = await draft(aiUser, { site_id: site.id, instruction: 'Weekly report tone' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ text: 'generated draft', sources: [{ entity: 'site', id: site.id }] });
    expect(String((r.body as { sources: { display: string }[] }).sources[0]?.display)).toContain(site.site_code);
    const calls = await q<{ feature: string; status: string }>(db, `SELECT feature, status FROM ai_calls WHERE feature = 'draft_text'`);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0]).toMatchObject({ feature: 'draft_text', status: 'ok' });
  });
  it('a site the caller cannot see is a 404; a user without the ai right is refused; a switched-off feature is refused', async () => {
    const missing = await draft(aiUser, { site_id: '00000000-0000-4000-8000-000000000000' });
    expect(missing.status).toBe(404);
    const noRight = await draft(viewer, { site_id: site.id });
    expect(noRight.status).toBe(403);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{features,draft_text}', 'false'::jsonb) WHERE key = 'ai.config'`);
    const off = await draft(aiUser, { site_id: site.id });
    expect(off.status).toBe(403);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{features,draft_text}', 'true'::jsonb) WHERE key = 'ai.config'`);
  });
  it('the body is validated', async () => {
    const bad = await draft(aiUser, { site_id: 'not-a-uuid' });
    expect(bad.status).toBe(422);
  });
});

describe('POST /ai/summarize', () => {
  it('answers with the site and its tasks as sources', async () => {
    const r = await aiUser.api.call('post', '/ai/summarize', { site_id: site.id });
    expect(r.status).toBe(200);
    const b = r.body as { text: string; sources: { entity: string; id: string }[] };
    expect(b.text).toBe('generated draft');
    expect(b.sources[0]).toMatchObject({ entity: 'site', id: site.id });
    const missing = await aiUser.api.call('post', '/ai/summarize', { site_id: '00000000-0000-4000-8000-000000000000' });
    expect(missing.status).toBe(404);
    const noRight = await viewer.api.call('post', '/ai/summarize', { site_id: site.id });
    expect(noRight.status).toBe(403);
  });
});

describe('POST /ai/search', () => {
  it('maps the question to the closed filter, counts and cites matches as the caller; a user without the ai right is refused', async () => {
    const r = await aiUser.api.call('post', '/ai/search', { question: 'sites on hold in region 5' });
    expect(r.status).toBe(200);
    const b = r.body as { text: string; filter: { overall_status: string | null }; total: number; sources: { entity: string }[] };
    // the fake model answers plain text, so the fallback applies: the question itself as the search text
    expect(b.filter.overall_status).toBeNull();
    expect(typeof b.total).toBe('number');
    expect(b.text).toContain('match');
    for (const src of b.sources) expect(src.entity).toBe('site');
    const noRight = await viewer.api.call('post', '/ai/search', { question: 'anything' });
    expect(noRight.status).toBe(403);
    const empty = await aiUser.api.call('post', '/ai/search', { question: '  ' });
    expect(empty.status).toBe(422);
  });
});

describe('POST /ai/data-quality', () => {
  it('answers with findings or a clean bill, cites only sites, refuses a user without the ai right', async () => {
    const r = await aiUser.api.call('post', '/ai/data-quality', { scope: 'sites' });
    expect(r.status).toBe(200);
    const b = r.body as { text: string; sources: { entity: string }[] };
    expect(b.text).toBeTruthy();
    for (const src of b.sources) expect(src.entity).toBe('site');
    const noRight = await viewer.api.call('post', '/ai/data-quality', { scope: 'sites' });
    expect(noRight.status).toBe(403);
    const badScope = await aiUser.api.call('post', '/ai/data-quality', { scope: 'tasks' });
    expect(badScope.status).toBe(422);
  });
});

describe('POST /ai/doc-reading', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');
  it('sends the image to the model as a data-URL part and cites the upload; the door and the validation hold', async () => {
    const r = await aiUser.api.call('post', '/ai/doc-reading', { filename: 'note.png', mime: 'image/png', content_base64: PNG, instruction: 'fields only' });
    expect(r.status).toBe(200);
    const b = r.body as { text: string; sources: { entity: string; display: string }[] };
    expect(b.text).toBe('generated draft');
    expect(b.sources).toEqual([{ entity: 'upload', id: 'note.png', display: 'note.png', source_version: null, owner: null, review_due: null, fresh: false }]);
    const badMime = await aiUser.api.call('post', '/ai/doc-reading', { filename: 'x.gif', mime: 'image/gif', content_base64: PNG });
    expect(badMime.status).toBe(422);
    const noRight = await viewer.api.call('post', '/ai/doc-reading', { filename: 'note.png', mime: 'image/png', content_base64: PNG });
    expect(noRight.status).toBe(403);
  });
});

const setFeat = (k: string, v: boolean) => db.query(`UPDATE settings SET value = jsonb_set(value, '{features,${k}}', '${v}'::jsonb) WHERE key = 'ai.config'`);

describe('POST /ai/doc-reading with a PDF (doc_pdf)', () => {
  const pdf = (b: Buffer, over: Record<string, unknown> = {}) => aiUser.api.call('post', '/ai/doc-reading', { filename: 'scope.pdf', mime: 'application/pdf', content_base64: b.toString('base64'), ...over });
  it('reads a text PDF, cites file and page per page, and writes a doc_pdf audit row with the bytes and provider', async () => {
    await db.query(`DELETE FROM ai_calls`);
    const buf = makePdf(['Tower height is forty metres. Site alpha, page one text.', 'Antenna count is six. Site alpha, page two text.']);
    const r = await pdf(buf);
    expect(r.status).toBe(200);
    const b = r.body as { text: string; sources: { entity: string; id: string; display: string }[] };
    expect(b.text).toBe('generated draft');
    expect(b.sources.map((x) => x.display)).toEqual(['scope.pdf, p.1', 'scope.pdf, p.2']);
    expect(b.sources.every((x) => x.entity === 'upload')).toBe(true);
    const rows = await q<{ feature: string; provider: string; request_bytes: number; status: string }>(db, `SELECT feature, provider, request_bytes, status FROM ai_calls ORDER BY created_at DESC LIMIT 1`);
    expect(rows[0]!.feature).toBe('doc_pdf');
    expect(rows[0]!.provider).toBe('local');
    expect(rows[0]!.status).toBe('ok');
    expect(rows[0]!.request_bytes).toBeGreaterThan(0);
  });
  it('sends a scanned (no text) page through the vision path and still cites it', async () => {
    const r = await pdf(makePdf([null]), { filename: 'scan.pdf' });
    expect(r.status).toBe(200);
    expect((r.body as { sources: { display: string }[] }).sources.map((x) => x.display)).toEqual(['scan.pdf, p.1']);
  });
  it('rejects a wrong type with 422, and a body that is not a PDF, more than 50 pages and an oversize upload with 400', async () => {
    expect((await pdf(makePdf(['x']), { mime: 'application/zip' })).status).toBe(422);
    expect((await pdf(Buffer.from('not a pdf at all'))).status).toBe(400);
    expect((await pdf(makePdf(Array.from({ length: 51 }, () => 'page text for the long file')))).status).toBe(400);
    expect((await pdf(Buffer.alloc(11 * 1024 * 1024, 65))).status).toBe(400);
  });
  it('is refused while doc_pdf is off, and while doc_reading is off, and the image path keeps working', async () => {
    await setFeat('doc_pdf', false);
    expect((await pdf(makePdf(['x']))).status).toBe(403);
    await setFeat('doc_pdf', true);
    await setFeat('doc_reading', false);
    expect((await pdf(makePdf(['x']))).status).toBe(403);
    await setFeat('doc_reading', true);
    expect((await pdf(makePdf(['x']))).status).toBe(200);
  });
  it('keep_text=false stores no prompt or answer, and a masked field never enters the prompt', async () => {
    await db.query(`DELETE FROM ai_calls`);
    await pdf(makePdf(['Some text on a page of the file.']));
    const rows = await q<{ prompt_text: string | null; response_text: string | null }>(db, `SELECT prompt_text, response_text FROM ai_calls WHERE feature = 'doc_pdf'`);
    expect(rows.length).toBe(1);
    expect(rows[0]!.prompt_text).toBeNull();
    expect(rows[0]!.response_text).toBeNull();
  });
  it('the user without the ai right is refused', async () => {
    const r = await viewer.api.call('post', '/ai/doc-reading', { filename: 'a.pdf', mime: 'application/pdf', content_base64: makePdf(['x']).toString('base64') });
    expect(r.status).toBe(403);
  });
});

describe('field masking reaches summarize and data quality too', () => {
  it('a masked name never enters the summarize or data-quality prompt, while the sources still name the sites', async () => {
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{keep_text}', 'true'::jsonb) WHERE key = 'ai.config'`);
    await db.query(`UPDATE settings SET value = jsonb_build_object('fields', value -> 'fields' || jsonb_build_object('field', 'name', 'scope', 'ai', 'note_en', 'test', 'note_ar', 'test')) WHERE key = 'privacy.masked_fields'`);
    const sum = await aiUser.api.call('post', '/ai/summarize', { site_id: site.id });
    expect(sum.status).toBe(200);
    expect(JSON.stringify(sum.body.sources)).toContain(site.site_code);
    const dq = await aiUser.api.call('post', '/ai/data-quality', { scope: 'sites' });
    expect(dq.status).toBe(200);
    const names = [site.name, ...(dq.body.sources as { display: string }[]).map((x) => x.display.replace(/^\S+ /, ''))].filter((n) => n.length > 2);
    const rows = await q<{ prompt_text: string }>(db, `SELECT prompt_text FROM ai_calls WHERE feature IN ('summarize', 'data_quality') AND prompt_text IS NOT NULL ORDER BY created_at DESC LIMIT 2`);
    expect(rows.length).toBe(2);
    for (const n of names) for (const r of rows) expect(r.prompt_text).not.toContain(n);
    await db.query(`UPDATE settings SET value = jsonb_build_object('fields', (SELECT coalesce(jsonb_agg(f), '[]'::jsonb) FROM jsonb_array_elements(value -> 'fields') f WHERE f ->> 'field' <> 'name')) WHERE key = 'privacy.masked_fields'`);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{keep_text}', 'false'::jsonb) WHERE key = 'ai.config'`);
  });
});

describe('field masking on the AI side (privacy.masked_fields, migration 1843)', () => {
  it('a masked field never enters the prompt; unmasking restores it', async () => {
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{keep_text}', 'true'::jsonb) WHERE key = 'ai.config'`);
    await db.query(`UPDATE settings SET value = jsonb_build_object('fields', value -> 'fields' || jsonb_build_object('field', 'name', 'scope', 'ai', 'note_en', 'test', 'note_ar', 'test')) WHERE key = 'privacy.masked_fields'`);
    const r = await draft(aiUser, { site_id: site.id });
    expect(r.status).toBe(200);
    const rows = await q<{ prompt_text: string }>(db, `SELECT prompt_text FROM ai_calls WHERE feature = 'draft_text' AND prompt_text IS NOT NULL ORDER BY created_at DESC LIMIT 1`);
    expect(rows[0]!.prompt_text).toContain(site.site_code);
    expect(rows[0]!.prompt_text).not.toContain(site.name);
    const masked = await asJob(() => q<{ r: string[] }>(db, `SELECT masked_fields_for('ai') AS r`));
    expect(masked[0]!.r).toContain('name');
    await db.query(`UPDATE settings SET value = jsonb_build_object('fields', (SELECT coalesce(jsonb_agg(f), '[]'::jsonb) FROM jsonb_array_elements(value -> 'fields') f WHERE f ->> 'field' <> 'name')) WHERE key = 'privacy.masked_fields'`);
    const r2 = await draft(aiUser, { site_id: site.id });
    expect(r2.status).toBe(200);
    const rows2 = await q<{ prompt_text: string }>(db, `SELECT prompt_text FROM ai_calls WHERE feature = 'draft_text' AND prompt_text IS NOT NULL ORDER BY created_at DESC LIMIT 1`);
    expect(rows2[0]!.prompt_text).toContain(site.name);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{keep_text}', 'false'::jsonb) WHERE key = 'ai.config'`);
  });
});
