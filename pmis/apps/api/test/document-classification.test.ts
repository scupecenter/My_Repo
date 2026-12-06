import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOC_GRANTS, PDF, docFlow, slotOf, upload } from './doc-helpers';
import { startApp, superDbDocs } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** Document classification (migration 1902): a restricted type's files open for the admin, the uploader, the holders of the task (L2 included) and document_types viewers only; the audit row carries the level. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DOCS as string });
  db = await superDbDocs();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('document classification', () => {
  it('internal (default) changes nothing; restricted closes the download to outsiders and audits the level', async () => {
    const f = await docFlow(app, db, 'A2', { region: 5 });
    const s = await slotOf(f.e.api, f.taskId, 'A2');
    const up = await upload(f.e.api, f.taskId, s.id, PDF, 'secret.pdf');
    const id = up.body.id as string;
    const outsider = await actor(app, db, { level: 'entry', regions: [5], grants: DOC_GRANTS });
    const viewer = await actor(app, db, { level: 'entry', regions: [5], grants: [...DOC_GRANTS, ['document_types', 'view']] });
    const admin = (await plainAdmin(app, db, true)).api;
    expect((await outsider.api.call('get', `/files/${id}/download`)).status).toBe(200);
    try {
      await db.query(`UPDATE document_types SET classification = 'restricted' WHERE code = 'A2'`);
      expect((await outsider.api.call('get', `/files/${id}/download`)).status).toBe(403);
      const denied = await outsider.api.call('get', `/files/${id}/download`);
      expect(denied.body.code).toBe('restricted_document');
      for (const who of [f.e.api, f.a.api, viewer.api, admin]) expect((await who.call('get', `/files/${id}/download`)).status).toBe(200);
      const rows = (await db.query(`SELECT after FROM audit_log WHERE action = 'document_file_download' AND entity_id = $1`, [id])).rows;
      expect(rows.some((r) => r.after.classification === 'restricted')).toBe(true);
      expect(rows.some((r) => r.after.classification === 'internal')).toBe(true);
    } finally {
      await db.query(`UPDATE document_types SET classification = 'internal' WHERE code = 'A2'`);
    }
  });

  it('the level is part of the type spec and only the three values are accepted', async () => {
    const admin = (await plainAdmin(app, db, true)).api;
    const code = `CLS${Date.now() % 100000}`;
    const bad = await admin.call('post', '/document-library', {
      code, kind: 'scanned_document', name_en: 'Level test', placements: [{ target: 'task', ref: 'A2' }], formats: ['pdf'], classification: 'secret', reason: 'level test',
    });
    expect([400, 422]).toContain(bad.status);
    const ok = await admin.call('post', '/document-library', {
      code, kind: 'scanned_document', name_en: 'Level test', placements: [{ target: 'task', ref: 'A2' }], formats: ['pdf'], classification: 'restricted', reason: 'level test',
    });
    expect([200, 201]).toContain(ok.status);
    expect(ok.body.classification).toBe('restricted');
  });
});
