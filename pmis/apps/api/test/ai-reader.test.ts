import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/**
 * AI record reader (contract 0.15.9586): GET /ai/records/{kind}/{id} reads one register record, task, document, company
 * or warehouse item as the caller - row security is the only gate, so a row outside the caller's regions answers 404,
 * the same shape as an id that does not exist. A caller without the ai view right, or a mode of off, is refused 403.
 * Masked field codes (privacy.masked_fields, scope ai or both) are omitted from the answer. The suite puts every
 * setting back at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
let aiUser: Actor;
let viewer: Actor;

const OFF_CFG = { access: 'off', provider: 'local', providers: { local: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 }, external: { endpoint_url: '', models: [], default_model: '', timeout_ms: 30000 } }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [], retention_days: 365 };

interface Row { id: string }
const MISSING = '00000000-0000-4000-8000-000000000000';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  aiUser = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('sites', 'view'), ...G('sites.documents', 'view')], regions: [5], modules: null });
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"read"'::jsonb) WHERE key = 'ai.config'`);
});

afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ai.config'`, [JSON.stringify(OFF_CFG)]);
  await db.end();
  await app.close();
});

const read = (who: Actor, kind: string, id: string) => who.api.call('get', `/ai/records/${kind}/${id}`);

/** One row of the kind in region 5 (allow) and, for the region-gated kinds, one outside it (deny). */
async function fixtures() {
  const regIn = await q<Row>(db, `SELECT id::text FROM register_records WHERE region_id = 5 ORDER BY created_at LIMIT 1`);
  const regOut = await q<Row>(db, `SELECT id::text FROM register_records WHERE region_id IS NOT NULL AND region_id <> 5 ORDER BY created_at LIMIT 1`);
  const taskIn = await q<Row>(db, `SELECT id::text FROM task_instances WHERE region_id = 5 ORDER BY created_at LIMIT 1`);
  const taskOut = await q<Row>(db, `SELECT id::text FROM task_instances WHERE region_id <> 5 ORDER BY created_at LIMIT 1`);
  const docIn = await q<Row>(db, `SELECT f.id::text FROM document_files f JOIN document_slots sl ON sl.id = f.slot_id WHERE sl.region_id = 5 AND f.is_current AND f.withdrawn_at IS NULL ORDER BY f.uploaded_at LIMIT 1`);
  const docOut = await q<Row>(db, `SELECT f.id::text FROM document_files f JOIN document_slots sl ON sl.id = f.slot_id WHERE sl.region_id <> 5 AND f.is_current AND f.withdrawn_at IS NULL ORDER BY f.uploaded_at LIMIT 1`);
  const company = await q<Row>(db, `SELECT id::text FROM external_parties ORDER BY name LIMIT 1`);
  const item = await q<Row>(db, `SELECT id::text FROM warehouse_items ORDER BY item_code LIMIT 1`);
  return { regIn: regIn[0]?.id, regOut: regOut[0]?.id ?? MISSING, taskIn: taskIn[0]?.id, taskOut: taskOut[0]?.id ?? MISSING, docIn: docIn[0]?.id, docOut: docOut[0]?.id ?? MISSING, company: company[0]?.id, item: item[0]?.id };
}

describe('GET /ai/records/{kind}/{id}', () => {
  it('reads each of the five kinds as the caller and answers the record fields', async () => {
    const f = await fixtures();
    const cases: [string, string | undefined][] = [
      ['register-record', f.regIn],
      ['task', f.taskIn],
      ['document', f.docIn],
      ['company', f.company],
      ['warehouse-item', f.item],
    ];
    for (const [kind, id] of cases) {
      expect(id, `seed has a ${kind}`).toBeTruthy();
      const r = await read(aiUser, kind, id!);
      expect(r.status, `${kind} reads`).toBe(200);
      expect(r.body).toMatchObject({ kind, id });
      expect(typeof (r.body as { display: string }).display).toBe('string');
      expect(Array.isArray((r.body as { fields: unknown[] }).fields)).toBe(true);
    }
  });

  it('a row outside the caller regions is a 404, the same shape as a missing id', async () => {
    const f = await fixtures();
    for (const [kind, id] of [['register-record', f.regOut], ['task', f.taskOut], ['document', f.docOut]] as const) {
      const denied = await read(aiUser, kind, id);
      expect(denied.status, `${kind} denied is 404`).toBe(404);
      const missing = await read(aiUser, kind, MISSING);
      expect(missing.status).toBe(404);
      expect((denied.body as { code?: string }).code).toBe((missing.body as { code?: string }).code);
    }
  });

  it('a caller without the ai view right is refused; mode off is refused; an unknown kind is a 422', async () => {
    const f = await fixtures();
    const noRight = await read(viewer, 'company', f.company!);
    expect(noRight.status).toBe(403);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"off"'::jsonb) WHERE key = 'ai.config'`);
    const off = await read(aiUser, 'company', f.company!);
    expect(off.status).toBe(403);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', '"read"'::jsonb) WHERE key = 'ai.config'`);
    const badKind = await read(aiUser, 'site', f.company!);
    expect([400, 422]).toContain(badKind.status);
  });

  it('a masked field code is omitted from the answer; unmasking restores it', async () => {
    const f = await fixtures();
    const before = await read(aiUser, 'company', f.company!);
    expect(before.status).toBe(200);
    expect(JSON.stringify(before.body)).toContain('"code":"name"');
    await db.query(`UPDATE settings SET value = jsonb_build_object('fields', value -> 'fields' || jsonb_build_object('field', 'name', 'scope', 'ai', 'note_en', 'test', 'note_ar', 'test')) WHERE key = 'privacy.masked_fields'`);
    const masked = await read(aiUser, 'company', f.company!);
    expect(masked.status).toBe(200);
    expect(JSON.stringify(masked.body)).not.toContain('"code":"name"');
    expect((masked.body as { display: string }).display.length).toBeGreaterThan(0);
    await db.query(`UPDATE settings SET value = jsonb_build_object('fields', (SELECT coalesce(jsonb_agg(f2), '[]'::jsonb) FROM jsonb_array_elements(value -> 'fields') f2 WHERE f2 ->> 'field' <> 'name')) WHERE key = 'privacy.masked_fields'`);
    const after = await read(aiUser, 'company', f.company!);
    expect(JSON.stringify(after.body)).toContain('"code":"name"');
  });
  it('a document answers its extracted library text (AI-INT-F): status, size, truncation and the masked code', async () => {
    const f = await fixtures();
    const slot = await q<{ slot_id: string }>(db, `SELECT slot_id::text FROM document_files WHERE id = $1::uuid`, [f.docIn]);
    const sc = await q<{ k: string | null }>(db, `SELECT register_key AS k FROM document_slots WHERE id = $1::uuid`, [slot[0]!.slot_id]);
    const body = (r: { body: unknown }) => (r.body as { fields: { code: string; value: unknown }[] }).fields;
    const val = (r: { body: unknown }, code: string) => body(r).find((x) => x.code === code)?.value;
    await db.query(`DELETE FROM document_texts WHERE file_id = $1::uuid`, [f.docIn]);
    const pending = await read(aiUser, 'document', f.docIn!);
    expect(pending.status).toBe(200);
    if (sc[0]?.k === null) expect(val(pending, 'text_status')).toBe('pending');
    const long = 'tower inspection report '.repeat(1200);
    await db.query(`INSERT INTO document_texts (file_id, slot_id, status, text_norm, chars) VALUES ($1::uuid, $2::uuid, 'done', $3, $4)`, [f.docIn, slot[0]!.slot_id, long, long.length]);
    try {
      const r = await read(aiUser, 'document', f.docIn!);
      if (sc[0]?.k === null) {
        expect(val(r, 'text_status')).toBe('done');
        expect(val(r, 'text_chars')).toBe(long.length);
        expect(val(r, 'text_truncated')).toBe(true);
        expect((val(r, 'text') as string).length).toBe(20000);
        await db.query(`UPDATE settings SET value = jsonb_build_object('fields', value -> 'fields' || jsonb_build_object('field', 'text', 'scope', 'ai', 'note_en', 'test', 'note_ar', 'test')) WHERE key = 'privacy.masked_fields'`);
        const masked = await read(aiUser, 'document', f.docIn!);
        expect(JSON.stringify(masked.body)).not.toContain('"code":"text"');
        await db.query(`UPDATE settings SET value = jsonb_build_object('fields', (SELECT coalesce(jsonb_agg(f2), '[]'::jsonb) FROM jsonb_array_elements(value -> 'fields') f2 WHERE f2 ->> 'field' <> 'text')) WHERE key = 'privacy.masked_fields'`);
      }
      const noDocs = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('sites', 'view')], regions: [5], modules: null });
      const bare = await read(noDocs, 'document', f.docIn!);
      expect(bare.status).toBe(200);
      expect(JSON.stringify(bare.body)).not.toContain('"code":"text');
      const denied = await read(aiUser, 'document', f.docOut);
      expect(denied.status).toBe(404);
    } finally {
      await db.query(`DELETE FROM document_texts WHERE file_id = $1::uuid`, [f.docIn]);
    }
  });
});
