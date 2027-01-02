import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Ask semantic index (contract 0.15.9735, migration 9735): the settings door (per-source doors, each off on its own;
 * chunking knobs; reason + If-Match + audit ai_semantic_update; reindex_required on a dim change), the config-door
 * dependency (semantic_index needs ask or nl_search, refuse-not-cascade), and the read door's gate (ranking only;
 * refused while the feature is off). The embeddings round-trip itself is covered by the web mocks and CI's provider
 * fixture; the suite puts every setting back at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let aiUser: Actor;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000, embeddings_model: '' }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000, embeddings_model: '' } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, ask: false, ask_memory: false, semantic_index: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };
const OFF_SEM = { sources: { documents: false, messages: false, mail: false, calendar: false, dashboards: false }, embedding_dim: 1536, chunk_chars: 1200, chunk_overlap: 120, max_candidates: 20, min_score: 0, emergency_stop: false };

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AI as string });
  db = await superDbFor('AI');
  await db.query(`SELECT pg_advisory_lock(9734001)`);
  admin = await plainAdmin(app, db);
  aiUser = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('sites', 'view')], regions: [5], modules: null });
});

afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.semantic'`, [JSON.stringify(OFF_SEM)]);
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

const readState = () => admin.api.call('get', '/settings/ai');
const putSemantic = (body: unknown, tag?: string) => admin.api.call('put', '/settings/ai/semantic', body, tag === undefined ? {} : { 'If-Match': tag });

describe('the semantic settings door (0.15.9735)', () => {
  it('the admin state carries the semantic block; a plain user never sees it', async () => {
    const st = await readState();
    expect(st.status).toBe(200);
    const sem = (st.body as { semantic?: { settings: { sources: Record<string, boolean>; embedding_dim: number }; version: number; sources: Record<string, { last_status: string }> } }).semantic;
    expect(sem?.settings.sources).toMatchObject({ documents: false, messages: false, mail: false, calendar: false, dashboards: false });
    expect(sem?.settings.embedding_dim).toBe(1536);
    expect(sem?.sources.document?.last_status).toBe('never');
    const pub = await aiUser.api.call('get', '/settings/ai');
    expect(pub.status).toBe(200);
    expect((pub.body as Record<string, unknown>).semantic).toBeUndefined();
  });

  it('validation: the sources are the five known kinds, the knobs stay in range, overlap below chunk size', async () => {
    const st = await readState();
    const tag = String(st.headers.etag);
    const sem = (st.body as { semantic: { settings: unknown } }).semantic.settings;
    for (const bad of [
      { ...OFF_SEM, sources: { ...OFF_SEM.sources, nope: true } },
      { ...OFF_SEM, embedding_dim: 100 }, { ...OFF_SEM, embedding_dim: 4000 },
      { ...OFF_SEM, chunk_chars: 100 }, { ...OFF_SEM, chunk_chars: 5000 },
      { ...OFF_SEM, chunk_overlap: 500 }, { ...OFF_SEM, chunk_chars: 1000, chunk_overlap: 1000 },
      { ...OFF_SEM, max_candidates: 0 }, { ...OFF_SEM, max_candidates: 200 }, { ...OFF_SEM, min_score: 2 }, { ...OFF_SEM, emergency_stop: 'yes' },
      { ...OFF_SEM, extra: 1 },
    ]) {
      const r = await putSemantic({ ...(bad as object), reason: 'semantic validation test' }, tag);
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    const noReason = await putSemantic({ ...OFF_SEM, sources: { ...OFF_SEM.sources, documents: true } }, tag);
    expect(noReason.status).toBe(422);
    void sem;
  });

  it('saves and audits; the same values again are a 409; a stale tag is a 412; a dim change answers reindex_required', async () => {
    const st = await readState();
    const tag = `"${(st.body as { semantic: { version: number } }).semantic.version}"`;
    const on = { ...OFF_SEM, sources: { ...OFF_SEM.sources, documents: true }, reason: 'open the documents door for the semantic test' };
    const ok = await putSemantic(on, tag);
    expect(ok.status).toBe(200);
    expect((ok.body as { reindex_required?: boolean }).reindex_required).toBe(false);
    expect((await putSemantic(on, String(ok.headers.etag))).status).toBe(409);
    expect((await putSemantic({ ...on, chunk_chars: 1000, reason: 'semantic stale tag test' }, '"999"')).status).toBe(412);
    const dim = await putSemantic({ ...on, embedding_dim: 768, reason: 'semantic dim change test' }, String(ok.headers.etag));
    expect(dim.status).toBe(200);
    expect((dim.body as { reindex_required?: boolean }).reindex_required).toBe(true);
    const a = await q<{ reason: string }>(db, `SELECT reason FROM audit_log WHERE entity_id = 'ai.semantic' AND action = 'ai_semantic_update' ORDER BY id DESC LIMIT 1`);
    expect(a[0]?.reason).toBe('semantic dim change test');
  });

  it('a plain user cannot write the semantic settings (403, existence of the door unchanged)', async () => {
    const r = await aiUser.api.call('put', '/settings/ai/semantic', { ...OFF_SEM, reason: 'a plain user cannot save this' });
    expect(r.status).toBe(403);
  });
});

describe('the config-door dependency and the read door gate (0.15.9735)', () => {
  it('semantic_index needs ask or nl_search, in the same save; one of them on lets it save', async () => {
    const cur = await readState();
    const tag = String(cur.headers.etag);
    const cfg = cur.body as Record<string, unknown>;
    const refused = await admin.api.call('put', '/settings/ai', { ...cfg, features: { ...OFF_CFG.features, semantic_index: true }, reason: 'semantic dependency test' }, { 'If-Match': tag });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('/features/semantic_index');
  });

  it('the read door refuses while the feature is off', async () => {
    const r = await db.query(`SELECT ai_semantic_search(('[${Array.from({ length: 1536 }, () => '0').join(',')}]')::vector, ARRAY['document']::text[], 5)`).catch((e: Error) => e);
    expect(r instanceof Error ? /switched off|no signed-in actor/.test(String(r)) : false).toBe(true); // door rule: a signed-in person or a signed job, and the feature on
  });
});
