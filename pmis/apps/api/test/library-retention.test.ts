import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDbDocs, type Api } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/**
 * Library retention and read functions (migrations 1385 and 1386, consolidated list items 18 and 21): the optional keep-for rule of a document type
 * (admin path, reason, If-Match, audited, never deleted), the read-only list of files past it, the stored checksum, and the text of generated forms
 * kept beside their HTML. Runs on the fifth database like the Document Library suite.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Api;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DOCS as string });
  db = await superDbDocs();
  admin = (await plainAdmin(app, db, true)).api;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> => (await db.query(sql, params)).rows as T[];
const ver = (v: number) => ({ 'If-Match': `"${v}"` });
const firstType = async (): Promise<{ doc_type_id: string; code: string; version: number }> => {
  const r = await admin.call('get', '/settings/library-retention');
  expect(r.status).toBe(200);
  expect(r.body.can_edit).toBe(true);
  const t = (r.body.items as { doc_type_id: string; code: string; version: number; retain_months: number | null }[]).find((i) => i.retain_months === null);
  expect(t).toBeTruthy();
  return t!;
};

describe('the retention rule of a document type', () => {
  it('sets, changes and switches off a rule with a reason, keeps the row and audits each change', async () => {
    const t = await firstType();
    const path = `/settings/library-retention/${t.doc_type_id}`;
    expect((await admin.call('put', path, { retain_months: 36, basis: 'approved' }, ver(t.version))).status).toBe(422);
    const bad = await admin.call('put', path, { retain_months: 0, basis: 'approved', reason: 'test retention' }, ver(t.version));
    expect(bad.status).toBe(422);
    const set = await admin.call('put', path, { retain_months: 36, basis: 'approved', reason: 'test retention' }, ver(t.version));
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ doc_type_id: t.doc_type_id, retain_months: 36, basis: 'approved', version: t.version + 1 });
    // the same values again are refused, a stale version is refused
    expect((await admin.call('put', path, { retain_months: 36, basis: 'approved', reason: 'test retention' }, ver(t.version + 1))).status).toBe(409);
    expect((await admin.call('put', path, { retain_months: 12, basis: 'uploaded', reason: 'test retention' }, ver(t.version))).status).toBe(412);
    const off = await admin.call('put', path, { retain_months: null, reason: 'test switch off' }, ver(t.version + 1));
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ retain_months: null });
    // the row is kept (hide, never delete)
    const rows = await q<{ retain_months: number | null; version: number }>('SELECT retain_months, version FROM library_retention WHERE doc_type_id = $1', [t.doc_type_id]);
    expect(rows).toEqual([{ retain_months: null, version: t.version + 2 }]);
    const audit = await q<{ reason: string }>(`SELECT reason FROM audit_log WHERE action = 'library_retention_update' AND entity_id = $1 ORDER BY id`, [t.code]);
    expect(audit.map((a) => a.reason)).toEqual(['test retention', 'test switch off']);
  });

  it('is refused for a user without the document types right, and reads stay open to a signed-in user', async () => {
    const t = await firstType();
    const plain = await actor(app, db, { level: 'entry', regions: [6], grants: [['sites', 'view']] });
    expect((await plain.api.call('put', `/settings/library-retention/${t.doc_type_id}`, { retain_months: 6, reason: 'test retention' }, ver(0))).status).toBe(403);
    const r = await plain.api.call('get', '/settings/library-retention');
    expect(r.status).toBe(200);
    expect(r.body.can_edit).toBe(false);
    expect((await plain.api.call('get', '/library/disposal-due')).status).toBe(403);
  });

  it('lists the files past their retention read only and answers the stored checksum', async () => {
    const r = await admin.call('get', '/library/disposal-due?limit=5');
    expect(r.status).toBe(200);
    expect(typeof r.body.total).toBe('number');
    expect(Array.isArray(r.body.items)).toBe(true);
    expect((await admin.call('get', '/library/disposal-due?limit=0')).status).toBe(422);
    expect((await admin.call('get', '/library/files/00000000-0000-4000-8000-000000000000/sha256')).status).toBe(404);
    expect((await admin.call('get', '/library/files/not-a-uuid/sha256')).status).toBe(404);
  });
});

describe('the text of generated forms and templates', () => {
  it('keeps a normalised text beside the HTML, without tags or scripts, and the column stays closed to the app role', async () => {
    const t = await q<{ id: string; text_norm: string | null }>(`SELECT id, text_norm FROM library_form_templates WHERE html IS NOT NULL LIMIT 1`);
    if (t.length) {
      expect(t[0]!.text_norm).not.toBeNull();
      expect(t[0]!.text_norm).not.toMatch(/<[a-z]/i);
    }
    const priv = await q<{ ok: boolean }>(`SELECT has_column_privilege('pmis_app', 'library_generated_docs', 'text_norm', 'SELECT') AS ok`);
    expect(priv[0]!.ok).toBe(false);
    const fn = await q<{ ok: boolean }>(`SELECT has_function_privilege('pmis_app', 'library_generated_search(text,text,integer)', 'EXECUTE') AS ok`);
    expect(fn[0]!.ok).toBe(true);
  });
});
