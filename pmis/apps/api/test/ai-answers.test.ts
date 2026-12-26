import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/**
 * Saved AI answers (contract 0.15.9589, migration 9589): POST/GET/DELETE /ai/answers and the export. The owner saves an answer
 * with the records it cited (each re-read as the caller), sees only their own, can export it as Markdown or CSV, and every save,
 * export and delete is an audit row. The ai view right and the read_write AI mode are both needed; the table has no app grant.
 * The suite puts the AI configuration back at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
let owner: Actor;
let other: Actor;
let viewer: Actor;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };
const setAccess = (mode: string) => db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', to_jsonb($1::text)) WHERE key = 'ai.config'`, [mode]);
const MISSING = '00000000-0000-4000-8000-000000000000';

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AI as string });
  db = await superDbFor('AI');
  await db.query(`SELECT pg_advisory_lock(9734001)`);
  owner = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read', 'view'), ...G('sites', 'view'), ...G('contractors', 'view'), ...G('library', 'view'), ...G('warehouse', 'view'), ...G('issues', 'view')], regions: [5], modules: null });
  other = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read', 'view'), ...G('sites', 'view'), ...G('contractors', 'view'), ...G('library', 'view'), ...G('warehouse', 'view'), ...G('issues', 'view')], regions: [5], modules: null });
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await setAccess('read_write');
});

afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.query(`DELETE FROM ai_saved_answers`);
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

async function company(): Promise<{ id: string; name: string }> {
  const r = await q<{ id: string; name: string }>(db, `SELECT id::text, name FROM external_parties ORDER BY name LIMIT 1`);
  return r[0]!;
}
const save = (who: Actor, body: unknown) => who.api.call('post', '/ai/answers', body);

describe('saved AI answers', () => {
  it('saves as the caller, lists and reads own rows, writes an audit row, and hides it from another person', async () => {
    const c = await company();
    const r = await save(owner, { title: 'Contractor note', question: 'Who is the contractor?', answer: 'It is ' + c.name, sources: [{ entity: 'company', id: c.id, display: c.name }] });
    expect(r.status).toBe(200);
    const id = (r.body as { id: string }).id;
    const list = await owner.api.call('get', '/ai/answers');
    expect(list.status).toBe(200);
    expect((list.body as { items: { id: string }[] }).items.map((x) => x.id)).toContain(id);
    expect((await owner.api.call('get', `/ai/answers/${id}`)).status).toBe(200);
    expect((await other.api.call('get', `/ai/answers/${id}`)).status).toBe(404);
    expect((await other.api.call('get', '/ai/answers')).body).toMatchObject({ total: 0 });
    const audit = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'ai_answer_save' AND entity_id = $1`, [id]);
    expect(audit[0]!.n).toBe(1);
    const owned = await q<{ owner_id: string }>(db, `SELECT owner_id::text FROM ai_saved_answers WHERE id = $1::uuid`, [id]);
    expect(owned[0]!.owner_id).toBeTruthy();
  });

  it('refuses a missing ai right, a mode that is not read_write, and a cited record the caller cannot read', async () => {
    const c = await company();
    const body = { title: 't', question: 'q', answer: 'a', sources: [{ entity: 'company', id: c.id, display: c.name }] };
    expect((await save(viewer, body)).status).toBe(403);
    await setAccess('read');
    expect((await save(owner, body)).status).toBe(403);
    expect((await owner.api.call('get', '/ai/answers')).status).toBe(403);
    await setAccess('read_write');
    const hidden = await save(owner, { ...body, sources: [{ entity: 'company', id: MISSING, display: 'x' }] });
    expect(hidden.status).toBe(422);
    expect((await save(owner, { ...body, title: '' })).status).toBe(422);
    expect((await save(owner, { ...body, extra: 1 })).status).toBe(422);
  });

  it('exports Markdown and CSV with an audit row; an id of another person is a 404', async () => {
    const c = await company();
    const r = await save(owner, { title: 'Export me', question: 'Q "quoted"', answer: '=SUM(1)', sources: [{ entity: 'company', id: c.id, display: c.name }] });
    const id = (r.body as { id: string }).id;
    const md = await owner.api.call('get', `/ai/answers/${id}/export`);
    expect(md.status).toBe(200);
    expect(md.text).toContain('# Export me');
    const csv = await owner.api.call('get', `/ai/answers/${id}/export?format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("\"'=SUM(1)\"");
    expect((await owner.api.call('get', `/ai/answers/${id}/export?format=pdf`)).status).toBe(422);
    expect((await other.api.call('get', `/ai/answers/${id}/export`)).status).toBe(404);
    const audit = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'ai_answer_export' AND entity_id = $1`, [id]);
    expect(audit[0]!.n).toBe(2);
  });

  it('deletes only the own row, with an audit row; the app role has no privilege on the table', async () => {
    const r = await save(owner, { title: 'Delete me', question: 'q', answer: 'a', sources: [] });
    const id = (r.body as { id: string }).id;
    expect((await other.api.call('delete', `/ai/answers/${id}`)).status).toBe(404);
    expect((await owner.api.call('delete', `/ai/answers/${id}`)).status).toBe(204);
    expect((await owner.api.call('get', `/ai/answers/${id}`)).status).toBe(404);
    const audit = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'ai_answer_delete' AND entity_id = $1`, [id]);
    expect(audit[0]!.n).toBe(1);
    const priv = await q<{ s: boolean; i: boolean }>(db, `SELECT has_table_privilege('pmis_app', 'ai_saved_answers', 'SELECT') AS s, has_table_privilege('pmis_app', 'ai_saved_answers', 'INSERT') AS i`);
    expect(priv[0]).toEqual({ s: false, i: false });
  });
});
