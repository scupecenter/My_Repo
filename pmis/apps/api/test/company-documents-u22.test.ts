import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 4034 (unification U-22 step 2): the company documents of 0744 onto document slots - the party owner, the mirror
 *  types, the copy, the dual write of company_document_save and the guarded read switch 'u22.company_documents'. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

describe('u22 company document slots', () => {
  it('mirrors every company document type as a document type with one version and a party placement', async () => {
    const rows = await q<{ code: string; mirrored: boolean }>(db, `SELECT t.code, EXISTS (
      SELECT 1 FROM document_types dt
      JOIN document_type_versions v ON v.doc_type_id = dt.id AND v.version_no = 1
      JOIN document_type_placements p ON p.doc_type_id = dt.id AND p.kind = 'party' AND p.party_type_code = t.code
      WHERE dt.code = 'company_' || t.code) AS mirrored FROM company_document_types t`);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.mirrored).toBe(true);
  });

  it('gives every company document a slot of the same id, and every stored file a current slot file', async () => {
    expect(await q(db, `SELECT 1 FROM company_documents d WHERE NOT EXISTS (SELECT 1 FROM document_slots s WHERE s.id = d.id AND s.party_id = d.party_id AND s.is_global AND s.task_id IS NULL)`)).toHaveLength(0);
    expect(await q(db, `SELECT 1 FROM company_documents d WHERE d.storage_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM document_files f WHERE f.slot_id = d.id AND f.is_current AND f.storage_key = d.storage_key)`)).toHaveLength(0);
  });

  it('keeps the slot in step when a document is saved (the dual write)', async () => {
    const pid = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor'::"ExternalPartyType", true) RETURNING id`, [`U22 ${Date.now()}`])).rows[0].id as string;
    const api = await loggedIn(app, await makeAdmin(db));
    const made = await api.call('post', `/companies/${pid}/documents`, { type_code: 'insurance', title: 'Policy', expires_on: '2032-01-01' });
    expect(made.status).toBe(201);
    expect((await q<{ party_id: string; status: string; valid_to: string; candidate_label: string }>(db,
      `SELECT party_id::text, status::text, valid_to::text, coalesce(candidate_label, '') AS candidate_label FROM document_slots WHERE id = $1`, [made.body.id])))
      .toEqual([{ party_id: pid, status: 'missing', valid_to: '2032-01-01', candidate_label: 'Policy' }]);
    const edited = await api.call('patch', `/companies/${pid}/documents/${made.body.id}`, { expires_on: '2033-02-02' }, { 'If-Match': `"${made.body.version}"` });
    expect(edited.status).toBe(200);
    expect((await q<{ valid_to: string }>(db, `SELECT valid_to::text FROM document_slots WHERE id = $1`, [made.body.id]))[0]!.valid_to).toBe('2033-02-02');
  });

  it('reads the file facts from the row until the guarded switch is set to slots', async () => {
    expect((await q<{ f: string }>(db, `SELECT u22_company_documents_file_from() AS f`))[0]!.f).toBe('row');
    // a guarded key: a plain database write is refused (0072)
    await expect(db.query(`UPDATE settings SET value = '{"file_from": "slots"}' WHERE key = 'u22.company_documents'`)).rejects.toThrow();
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('put', '/settings/company-documents-storage', { file_from: 'sideways', reason: 'not a source' })).status).toBe(422);
    const set = await api.call('put', '/settings/company-documents-storage', { file_from: 'slots', reason: 'prove the switch' });
    expect(set.status).toBe(200);
    try {
      expect(set.body.file_from).toBe('slots');
      expect((await q<{ f: string }>(db, `SELECT u22_company_documents_file_from() AS f`))[0]!.f).toBe('slots');
    } finally {
      expect((await api.call('put', '/settings/company-documents-storage', { file_from: 'row', reason: 'back to the row' })).status).toBe(200);
    }
  });

  it('owns the new functions to the definer', async () => {
    const rows = await q<{ proname: string; owner: string }>(db,
      `SELECT p.proname, p.proowner::regrole::text AS owner FROM pg_proc p
       WHERE p.proname IN ('u22_company_doc_type_ensure', 'u22_company_document_slot_sync', 'u22_company_documents_file_from',
         'u22_company_documents_read_json', 'admin_set_u22_company_documents_read', 'company_document_slot_json')`);
    expect(rows.length).toBe(6);
    for (const r of rows) expect(r.owner).toBe('pmis_definer');
  });
});
