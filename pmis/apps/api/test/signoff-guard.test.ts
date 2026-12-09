import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOC_GRANTS, PDF, docFlow, slotOf, slots, upload, type DocFlow } from './doc-helpers';
import { startApp, superDbDocs } from './helpers';
import { type Actor, actor, etag, plainAdmin } from './wf-helpers';

/**
 * ENG-15 (migration 1453): the guard of document_signoffs, through the API on the documents database. Off by default (409 feature_off); the level order
 * (1 first, 2 by another person, never twice); the sign_documents right; a revoke is a new row (level 1 only after level 2); a revoke by its signer or a
 * System Admin needs neither the right nor a document that can still be signed; a sign-off and its copy are read only where the document is visible.
 */
const REGION = 7;
const SIGN_GRANTS: [string, string][] = [...DOC_GRANTS, ['sites.documents', 'sign_documents']];
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let flow: DocFlow;
let s1: Actor;
let s2: Actor;
let outsider: Actor;
let fileId: string;
let enabled = false;

const sign = (who: Actor, level: number, ref = fileId) => who.api.call('post', '/documents/signoffs', { doc_kind: 'file', doc_ref: ref, level });
const revoke = (who: Actor, signoffId: string, reason = 'revoked in a test') => who.api.call('post', '/documents/signoffs/revocations', { signoff_id: signoffId, reason });

const setSwitch = async (on: boolean) => {
  const cur = await admin.api.call('get', '/settings/document-signoff');
  expect(cur.status).toBe(200);
  const r = await admin.api.call('put', '/settings/document-signoff', { reason: 'test', enabled: on, steps: 2, corner: 'bottom_right', page: 'last' }, { 'If-Match': etag(cur) });
  expect(r.status).toBe(200);
  enabled = on;
};

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DOCS as string });
  db = await superDbDocs();
  admin = await plainAdmin(app, db);
  flow = await docFlow(app, db, 'A2', { region: REGION });
  s1 = await actor(app, db, { level: 'entry', regions: [REGION], grants: SIGN_GRANTS });
  s2 = await actor(app, db, { level: 'entry', regions: [REGION], grants: SIGN_GRANTS });
  outsider = await actor(app, db, { level: 'view', regions: [4], grants: SIGN_GRANTS });
  const slot = await slotOf(flow.e.api, flow.taskId, 'A2');
  const up = await upload(flow.e.api, flow.taskId, slot.id, PDF, 'permit.pdf', { type: 'application/pdf' });
  expect(up.status).toBe(201);
  fileId = (await slots(flow.e.api, flow.taskId)).find((x) => x.doc_code === 'A2')!.files.find((f) => f.is_current)!.id;
});
afterAll(async () => {
  if (enabled) await setSwitch(false);
  await db.end();
  await app.close();
});

describe('ENG-15 sign-off guard', () => {
  it('is off by default: nobody signs', async () => {
    const r = await sign(s1, 1);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('feature_off');
  });

  it('keeps the level order, the right and the revoke rules', async () => {
    await setSwitch(true);
    // no sign_documents right: refused
    const noRight = await sign(flow.e, 1);
    expect(noRight.status).toBe(403);
    expect(noRight.body.code).toBe('action_forbidden');
    // level 2 waits for level 1
    const early = await sign(s2, 2);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('invalid_transition');
    // level 1, then not twice, and level 2 is never the same person
    const l1 = await sign(s1, 1);
    expect(l1.status).toBe(201);
    expect(l1.body).toMatchObject({ event: 'sign', level: 1 });
    expect((await sign(s2, 1)).status).toBe(409);
    expect((await sign(s1, 2)).status).toBe(409);
    const l2 = await sign(s2, 2);
    expect(l2.status).toBe(201);
    expect((await sign(s2, 2)).status).toBe(409);
    // level 1 is revoked only after level 2; only the signer or a System Admin revokes; a reason is needed
    expect((await revoke(s1, l1.body.id)).status).toBe(409);
    const stranger = await revoke(flow.e, l2.body.id);
    expect(stranger.status).toBe(403);
    expect((await revoke(s2, l2.body.id, 'x')).status).toBeGreaterThanOrEqual(400);
    const r2 = await revoke(s2, l2.body.id);
    expect(r2.status).toBe(201);
    expect(r2.body).toMatchObject({ event: 'revoke', level: 2, revokes_id: l2.body.id });
    expect((await revoke(s2, l2.body.id)).status).toBeGreaterThanOrEqual(400); // a sign-off is revoked once
    const r1 = await revoke(s1, l1.body.id);
    expect(r1.status).toBe(201);
    // history is kept: two sign rows and two revoke rows, none deleted
    const rows = await db.query(`SELECT event, level FROM document_signoffs WHERE doc_ref = $1 ORDER BY created_at, id`, [fileId]);
    expect(rows.rows.map((x) => `${x.event}${x.level}`)).toEqual(['sign1', 'sign2', 'revoke2', 'revoke1']);
    // the table is insert-only, even for the owner of the data
    await expect(db.query(`UPDATE document_signoffs SET reason = 'x' WHERE doc_ref = $1`, [fileId])).rejects.toThrow();
    await expect(db.query(`DELETE FROM document_signoffs WHERE doc_ref = $1`, [fileId])).rejects.toThrow();
  });

  it('lets the signer, and a System Admin, revoke without the right and after the file is withdrawn', async () => {
    const a = await sign(s1, 1);
    expect(a.status).toBe(201);
    const b = await sign(s2, 2);
    expect(b.status).toBe(201);
    // the signers lose the right and the file is withdrawn: it can no longer be signed ...
    await db.query(
      `DELETE FROM permission_grants WHERE action = 'sign_documents'::"PermissionAction" AND profile_id IN (
         SELECT p.profile_id FROM user_role_assignment_profiles p JOIN user_role_assignments x ON x.id = p.assignment_id WHERE x.user_id = ANY($1::uuid[]))`,
      [[s1.user.id, s2.user.id]],
    );
    await db.query(`UPDATE document_files SET is_current = false, withdrawn_at = now() WHERE id = $1`, [fileId]);
    // ... but a revoke still goes through: a System Admin for level 2, then the signer for level 1
    const adminRevoke = await revoke(admin, b.body.id, 'withdrawn file');
    expect(adminRevoke.status).toBe(201);
    const signerRevoke = await revoke(s1, a.body.id, 'withdrawn file');
    expect(signerRevoke.status).toBe(201);
    expect((await sign(admin, 1)).status).toBe(404); // a withdrawn file is not signed
    // the withdrawn file's sign-offs are still listed, read-only: nothing to sign, history visible, and a person of another region still gets a 404
    const listed = await admin.api.call('get', `/documents/signoffs?kind=file&ref=${fileId}`);
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({ enabled: true, current: false, can_sign: false, next_level: null });
    expect(listed.body.signoffs.filter((r: { event: string }) => r.event === 'sign').length).toBeGreaterThanOrEqual(2);
    expect((await outsider.api.call('get', `/documents/signoffs?kind=file&ref=${fileId}`)).status).toBe(404);
  });

  it('shows a sign-off and its copy only where the document is visible', async () => {
    const rows = await db.query(`SELECT id FROM document_signoffs WHERE doc_ref = $1 AND event = 'sign' ORDER BY created_at LIMIT 1`, [fileId]);
    const id = rows.rows[0].id as string;
    // a person of another region does not see the row or the copy
    expect((await outsider.api.call('get', `/documents/signoffs/${id}/copy`)).status).toBe(404);
    // the people of the site's region do (the withdrawn file's history stays readable)
    expect((await admin.api.call('get', `/documents/signoffs/${id}/copy`)).status).toBe(200);
    // a row whose document is not visible (here: the document is gone) is not served, even to a System Admin
    const orphan = randomUUID();
    const src = await db.query(`SELECT site_id, region_id, copy_key, copy_sha256, copy_kind, copy_size, signer_id, signer_name FROM document_signoffs WHERE id = $1`, [id]);
    const o = src.rows[0];
    await db.query('ALTER TABLE document_signoffs DISABLE TRIGGER USER');
    try {
      await db.query(
        `INSERT INTO document_signoffs (id, event, doc_kind, doc_ref, site_id, region_id, level, signer_id, signer_name, source_sha256, copy_key, copy_sha256, copy_kind, copy_size)
         VALUES ($1, 'sign', 'file', $2, $3, $4, 1, $5, $6, 'x', $7, $8, $9, $10)`,
        [randomUUID(), orphan, o.site_id, o.region_id, o.signer_id, o.signer_name, o.copy_key, o.copy_sha256, o.copy_kind, o.copy_size],
      );
      const orphanId = (await db.query(`SELECT id FROM document_signoffs WHERE doc_ref = $1`, [orphan])).rows[0].id as string;
      expect((await admin.api.call('get', `/documents/signoffs/${orphanId}/copy`)).status).toBe(404);
    } finally {
      await db.query('ALTER TABLE document_signoffs ENABLE TRIGGER USER');
    }
  });
});
