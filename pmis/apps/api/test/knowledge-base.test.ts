import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Migrations 2730 to 2732 (N-135, contract 0.15.2730): the Knowledge Base. The suite runs in its own database (TEST_DATABASE_URL_KBN): it switches the
 * module on and off. Editors are the people who hold the document_types edit right in all regions (a System Admin here); everyone else reads.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let reader: Actor;   // a plain user with a role of its own
let outsider: Actor; // a plain user with another role

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_KBN as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_KBN });
  await db.connect();
  admin = await plainAdmin(app, db);
  reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  outsider = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const roleCode = async (a: Actor): Promise<string> => (await q<{ code: string }>(db, 'SELECT r.code FROM roles r JOIN user_role_assignments ura ON ura.role_id = r.id WHERE ura.user_id = $1 LIMIT 1', [a.user.id]))[0]!.code;
const uniq = (): string => Math.random().toString(36).slice(2, 8);
const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const setModule = async (on: boolean): Promise<void> => {
  const cur = await admin.api.call('get', '/settings/knowledge-base');
  const res = await admin.api.call('put', '/settings/knowledge-base', { enabled: on, help_button: true, reason: 'test switch' }, { 'If-Match': etag(cur) });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.enabled).toBe(on);
};

describe('Knowledge Base (N-135)', () => {
  const slug = `sop-${uniq()}`;
  let id = '';
  let version = 0;

  it('is off by default and a plain user cannot change the setting', async () => {
    const res = await reader.api.call('get', '/settings/knowledge-base');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ enabled: false, help_button: true, can_edit: false });
    const put = await reader.api.call('put', '/settings/knowledge-base', { enabled: true, help_button: true, reason: 'no right' }, { 'If-Match': etag(res) });
    expect(put.status).toBe(403);
  });

  it('an editor writes a draft with a reason; a plain user cannot write', async () => {
    const body = { slug, title_en: 'How a site is received', body_en: '# Receive\n\n- check the gate', category: 'field', route: '/sites', roles: [] as string[], sort: 1 };
    expect((await reader.api.call('post', '/knowledge-base/articles', { ...body, reason: 'no right' })).status).toBe(403);
    expect((await admin.api.call('post', '/knowledge-base/articles', body)).status).toBe(422); // a reason is required
    const res = await admin.api.call('post', '/knowledge-base/articles', { ...body, reason: 'first page' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ slug, status: 'draft', version: 1, can_edit: true });
    id = res.body.id; version = res.body.version;
    const dup = await admin.api.call('post', '/knowledge-base/articles', { ...body, reason: 'same slug' });
    expect(dup.status).toBe(422); // kb_save raises validation_failed on /slug (duplicate), not a 409
    expect(dup.body.errors[0]).toMatchObject({ path: '/slug', code: 'duplicate' });
  });

  it('a draft is hidden from readers; a published page is hidden while the module is off', async () => {
    expect((await reader.api.call('get', `/knowledge-base/articles/${id}`)).status).toBe(404);
    const pub = await admin.api.call('post', `/knowledge-base/articles/${id}/status`, { status: 'published', reason: 'ready' }, { 'If-Match': `"${version}"` });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    version = pub.body.version;
    expect((await reader.api.call('get', `/knowledge-base/articles/${id}`)).status).toBe(404); // module off
    expect((await reader.api.call('get', '/knowledge-base/articles')).body.items).toEqual([]);
  });

  it('with the module on, a reader sees the page, filters by route, and the search group finds it', async () => {
    await setModule(true);
    const one = await reader.api.call('get', `/knowledge-base/articles/${id}`);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ slug, can_edit: false });
    const byRoute = await reader.api.call('get', '/knowledge-base/articles', undefined, {});
    expect(byRoute.body.items.map((x: { id: string }) => x.id)).toContain(id);
    const none = await reader.api.call('get', '/knowledge-base/articles?route=/nowhere');
    expect(none.body.items).toEqual([]);
    const found = await reader.api.call('get', '/search?q=received&types=knowledge');
    expect(found.status, JSON.stringify(found.body)).toBe(200);
    expect(JSON.stringify(found.body)).toContain('How a site is received');
  });

  it('a role audience limits who reads the page', async () => {
    const code = await roleCode(reader);
    const edit = await admin.api.call('put', `/knowledge-base/articles/${id}`, { roles: [code], reason: 'for one role' }, { 'If-Match': `"${version}"` });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    version = edit.body.version;
    expect((await reader.api.call('get', `/knowledge-base/articles/${id}`)).status).toBe(200);
    expect((await outsider.api.call('get', `/knowledge-base/articles/${id}`)).status).toBe(404);
    expect((await outsider.api.call('get', '/knowledge-base/articles')).body.items).toEqual([]);
    const stale = await admin.api.call('put', `/knowledge-base/articles/${id}`, { title_en: 'stale', reason: 'old version' }, { 'If-Match': '"1"' });
    expect(stale.status).toBe(412);
  });

  it('attaches and removes a Document Library file; revisions and audit rows are kept', async () => {
    const site = await makeSite(db);
    const U = uniq();
    const dt = await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'KB test', now()) RETURNING id`, [`KB${U}`]);
    const slot = await db.query(`INSERT INTO document_slots (site_id, region_id, doc_type_id, status) VALUES ($1, $2, $3, 'uploaded') RETURNING id`, [site.id, site.region, dt.rows[0].id]);
    const file = await db.query(`INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
      VALUES ($1, gen_random_uuid(), 'sop.pdf', 'sop.pdf', $2, 'application/pdf', 10, 'x', $3) RETURNING id`, [slot.rows[0].id, `kb/${U}`, admin.user.id]);
    const fid = file.rows[0].id as string;
    expect((await reader.api.call('post', `/knowledge-base/articles/${id}/files`, { file_id: fid, reason: 'no right' })).status).toBe(403);
    const att = await admin.api.call('post', `/knowledge-base/articles/${id}/files`, { file_id: fid, reason: 'the checklist' });
    expect(att.status, JSON.stringify(att.body)).toBe(200);
    expect(att.body.files).toHaveLength(1);
    expect((await admin.api.call('post', `/knowledge-base/articles/${id}/files`, { file_id: fid, reason: 'again' })).status).toBe(409);
    const det = await admin.api.call('delete', `/knowledge-base/articles/${id}/files/${fid}?reason=superseded`);
    expect(det.status, JSON.stringify(det.body)).toBe(200);
    expect(det.body.files).toHaveLength(0);
    const revs = await admin.api.call('get', `/knowledge-base/articles/${id}/revisions`);
    expect(revs.body.items.map((r: { action: string }) => r.action)).toEqual(expect.arrayContaining(['create', 'publish', 'edit', 'attach', 'detach']));
    expect((await reader.api.call('get', `/knowledge-base/articles/${id}/revisions`)).status).toBe(403);
  });

  it('the data reset keeps the three tables', async () => {
    const plan = await q<{ def: string }>(db, `SELECT string_agg(quote_literal(tbl), ',') AS def FROM data_reset_plan()`);
    for (const t of ['kb_articles', 'kb_article_revisions', 'kb_article_files']) expect(plan[0]!.def).toContain(t);
  });

  it('governance: stored settings, owner and version-bound approval gate citation and de-index', async () => {
    const gov = await admin.api.call('get', '/settings/knowledge-governance');
    expect(gov.status, JSON.stringify(gov.body)).toBe(200);
    expect(gov.body).toMatchObject({ enabled: false, require_owner: true, require_approval: true });
    expect((await reader.api.call('get', '/knowledge-base/governance/citable')).body.citable_ids).toEqual([]);
    expect((await reader.api.call('get', '/knowledge-base/governance/deindex')).status).toBe(403);
    expect((await admin.api.call('get', '/knowledge-base/governance/deindex')).body.deindex_ids).toContain(id);
    let cur = (await admin.api.call('get', `/knowledge-base/articles/${id}`)).body;
    const noOwner = await admin.api.call('put', `/knowledge-base/articles/${id}/governance`,
      { action: 'approve', reason: 'approve without owner' }, { 'If-Match': `"${cur.version}"` });
    expect(noOwner.status).toBe(422);
    const approved = await admin.api.call('put', `/knowledge-base/articles/${id}/governance`,
      { owner_id: reader.user.id, review_at: new Date(Date.now() + 180 * 24 * 60 * 60_000).toISOString(), expires_at: new Date(Date.now() + 365 * 24 * 60 * 60_000).toISOString(), conflicts_with: [], action: 'approve', reason: 'governed source' },
      { 'If-Match': `"${cur.version}"` });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.governance).toMatchObject({ owner_id: reader.user.id, approved_version: approved.body.version });
    const on = await admin.api.call('put', '/settings/knowledge-governance',
      { enabled: true, stale_after_days: 180, expiry_warning_days: 30, require_owner: true, require_approval: true,
        block_expired_citation: true, block_conflicted_citation: true, block_stale_citation: false, reason: 'turn governance on' },
      { 'If-Match': etag(gov) });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    const citable = await reader.api.call('get', '/knowledge-base/governance/citable');
    expect(citable.body.citable_ids).toContain(id);
    expect(citable.body.items[0].citation).toMatchObject({ slug, version: approved.body.version, freshness: 'fresh' });
    const edited = await admin.api.call('put', `/knowledge-base/articles/${id}`, { title_en: 'How a site is received (v2)', reason: 'content change' },
      { 'If-Match': `"${approved.body.version}"` });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((await reader.api.call('get', '/knowledge-base/governance/citable')).body.citable_ids).toEqual([]); // approval stale
    const reapproved = await admin.api.call('put', `/knowledge-base/articles/${id}/governance`,
      { action: 'approve', reason: 'approve exact version' }, { 'If-Match': `"${edited.body.version}"` });
    expect(reapproved.status, JSON.stringify(reapproved.body)).toBe(200);
    expect((await reader.api.call('get', '/knowledge-base/governance/citable')).body.citable_ids).toContain(id);
    const revoked = await admin.api.call('put', `/knowledge-base/articles/${id}/governance`,
      { action: 'revoke', reason: 'withdrawn' }, { 'If-Match': `"${reapproved.body.version}"` });
    expect(revoked.body.governance.status).toBe('revoked');
    expect((await admin.api.call('get', '/knowledge-base/governance/deindex')).body.deindex_ids).toContain(id);
    cur = revoked.body;
    const restored = await admin.api.call('put', `/knowledge-base/articles/${id}/governance`,
      { action: 'restore', reason: 'back in force' }, { 'If-Match': `"${cur.version}"` });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect((await reader.api.call('get', '/knowledge-base/governance/citable')).body.citable_ids).toContain(id);
    const evald = await reader.api.call('post', '/knowledge-base/governance/evaluate', {});
    expect(evald.body.citable_ids).toContain(id);
  });

  it('switches the module off again', async () => {
    await setModule(false);
    expect((await reader.api.call('get', `/knowledge-base/articles/${id}`)).status).toBe(404);
    expect((await admin.api.call('get', `/knowledge-base/articles/${id}`)).status).toBe(200); // editors still read
  });
});
