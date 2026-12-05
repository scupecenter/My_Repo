import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Pages (migration 0834, N-096). Everyone signed in reads; documents.edit writes; links to sites are returned only for sites the caller can see; a page is hidden, never
 * deleted; each save keeps the earlier text; a System Admin switches the section with a reason, If-Match and audit. The suite puts the setting back to its default.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let writer: Actor;
let limitedWriter: Actor;
let reader: Actor;
let site5: string;
let site6: string;
const REASON = 'Pages for the field teams';
const DEFAULT = { enabled: true, max_body: 20000 };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  writer = await actor(app, db, { level: 'view', grants: [...G('sites', 'view'), ...G('documents', 'edit')], regions: null, modules: null });
  limitedWriter = await actor(app, db, { level: 'view', grants: [...G('sites', 'view'), ...G('documents', 'edit')], regions: [5], modules: null });
  reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  site5 = (await makeSite(db, 5)).id;
  site6 = (await makeSite(db, 6)).id;
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'wiki.pages'`, [JSON.stringify(DEFAULT)]);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);

describe('Pages (0834)', () => {
  it('everyone reads the settings, only a System Admin edits, a signed-out caller gets 401', async () => {
    for (const [who, can] of [[reader, false], [admin, true]] as [Actor, boolean][]) {
      const r = await who.api.call('get', '/settings/wiki-pages');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ...DEFAULT, can_edit: can });
    }
    expect((await new Api(app).raw('get', '/settings/wiki-pages')).status).toBe(401);
    const tag = etag(await reader.api.call('get', '/settings/wiki-pages'));
    expect((await reader.api.call('put', '/settings/wiki-pages', { ...DEFAULT, enabled: false, reason: REASON }, { 'If-Match': tag })).status).toBe(403);
  });

  it('saves the settings with a reason, If-Match and audit, and refuses bad values', async () => {
    const tag = etag(await admin.api.call('get', '/settings/wiki-pages'));
    const put = (body: unknown, t?: string) => admin.api.call('put', '/settings/wiki-pages', body, t === undefined ? {} : { 'If-Match': t });
    expect((await put({ ...DEFAULT, reason: REASON })).status).toBe(428);
    expect((await put({ enabled: true, max_body: 10, reason: REASON }, tag)).status).toBe(422);
    expect((await put({ ...DEFAULT, reason: 'x' }, tag)).status).toBe(422);
    const ok = await put({ enabled: true, max_body: 5000, reason: REASON }, tag);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ max_body: 5000 });
    expect((await put({ enabled: true, max_body: 5000, reason: REASON }, etag(ok))).status).toBe(409);
    const rows = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE action = 'wiki_pages_update' AND entity_id = 'wiki.pages' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]?.after).toMatchObject({ max_body: 5000 });
    await put({ ...DEFAULT, reason: REASON }, etag(ok));
  });

  it('a writer creates, edits (with the version) and hides a page; a reader only reads', async () => {
    expect((await reader.api.call('post', '/wiki-pages', { title: 'SOP', body: 'x' })).status).toBe(403);
    const made = await writer.api.call('post', '/wiki-pages', { title: 'Tower climb SOP', body: 'Wear a harness.', site_ids: [site5] });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ title: 'Tower climb SOP', version: 1, sites: [{ id: site5 }] });
    const id = (made.body as { id: string }).id;
    const edited = await writer.api.call('put', `/wiki-pages/${id}`, { title: 'Tower climb SOP', body: 'Wear a harness and a helmet.', site_ids: [site5], version: 1 });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ version: 2, history: [{ version: 1 }] });
    expect([409, 412]).toContain((await writer.api.call('put', `/wiki-pages/${id}`, { title: 'x', body: '', version: 1 })).status);
    expect((await writer.api.call('put', `/wiki-pages/${id}`, { title: 'Tower climb SOP', body: 'Wear a harness and a helmet.', site_ids: [site5], version: 2 })).status).toBe(409);
    const read = await reader.api.call('get', `/wiki-pages/${id}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ body: 'Wear a harness and a helmet.' });
    expect((await reader.api.call('post', `/wiki-pages/${id}/hide`)).status).toBe(403);
    expect((await writer.api.call('post', `/wiki-pages/${id}/hide`)).status).toBe(200);
    expect((await reader.api.call('get', `/wiki-pages/${id}`)).status).toBe(404);
    const kept = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM wiki_pages WHERE id = $1 AND NOT is_active`, [id]);
    expect(kept[0]?.n).toBe('1');
  });

  it('a region-limited holder of documents.edit cannot write or hide pages (403); an all-regions holder can', async () => {
    expect((await limitedWriter.api.call('post', '/wiki-pages', { title: 'Limited', site_ids: [site5] })).status).toBe(403);
    const made = await writer.api.call('post', '/wiki-pages', { title: 'All regions', site_ids: [site5] });
    expect(made.status).toBe(201);
    const id = (made.body as { id: string }).id;
    expect((await limitedWriter.api.call('post', `/wiki-pages/${id}/hide`)).status).toBe(403);
  });

  it('links only to sites the caller can see, and returns only the visible links to a region-limited reader', async () => {
    const made = await writer.api.call('post', '/wiki-pages', { title: 'Two sites', body: 'rule', site_ids: [site5, site6] });
    expect(made.status).toBe(201);
    const id = (made.body as { id: string }).id;
    const links = await q<{ site_id: string }>(db, `SELECT site_id FROM wiki_page_sites WHERE page_id = $1`, [id]);
    expect(links.map((l) => l.site_id).sort()).toEqual([site5, site6].sort());
    const seen = await reader.api.call('get', `/wiki-pages/${id}`);
    expect((seen.body as { sites: { id: string }[] }).sites.map((s) => s.id)).toEqual([site5]);
    const bySite = await reader.api.call('get', `/wiki-pages?site_id=${site5}`);
    expect((bySite.body as { items: { id: string }[] }).items.map((p) => p.id)).toContain(id);
    const search = await reader.api.call('get', '/wiki-pages?q=rule');
    expect((search.body as { items: { id: string }[] }).items.map((p) => p.id)).toContain(id);
  });

  it('refuses a page under itself, a long title and a body over the setting', async () => {
    const a = await writer.api.call('post', '/wiki-pages', { title: 'A' });
    const idA = (a.body as { id: string }).id;
    const b = await writer.api.call('post', '/wiki-pages', { title: 'B', parent_id: idA });
    const idB = (b.body as { id: string }).id;
    expect((await writer.api.call('put', `/wiki-pages/${idA}`, { title: 'A', parent_id: idB, version: 1 })).status).toBe(422);
    expect((await writer.api.call('post', '/wiki-pages', { title: 'x'.repeat(121) })).status).toBe(422);
    expect((await writer.api.call('post', '/wiki-pages', { title: 'Big', body: 'x'.repeat(20001) })).status).toBe(422);
  });
});
