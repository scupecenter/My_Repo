import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jpegWithExif } from './doc-helpers';
import { Api, adminApi, startApp, superDb } from './helpers';
import { G, regCell } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/** DL-10: an acceptance document closes its task only through the task workflow and never a snag; a QC photo never closes a task. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Api;
const R = 7;
let e: Actor;
let siteId = '';
let typeId = '';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = (await adminApi(app, db)).api;
  e = await actor(app, db, { level: 'entry', regions: [R], grants: [...G('quality', 'view', 'create', 'edit'), ['sites', 'view'], ['sites', 'edit'], ['sites.documents', 'view'], ['sites.documents', 'download_documents']] });
  const a = await actor(app, db, { level: 'approve', regions: [R], grants: G('quality', 'view', 'approve') });
  await regCell(db, 'quality', R, 'entry', { user: [e.user.id] });
  await regCell(db, 'quality', R, 'approve', { user: [a.user.id] });
  typeId = (await admin.call('get', '/snag-types')).body.items.find((t: { code: string }) => t.code === 'QC_GENERAL').id as string;
  siteId = (await makeSite(db, R, { prefix: 'DL' })).id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('DL-10 acceptance documents vs QC photos', () => {
  it('no stored function links the document tables to a snag change, or the snag photos to a task change', async () => {
    const r = await db.query('SELECT function_name, reason FROM qc_dl10_leaks()');
    expect(r.rows).toEqual([]);
  });

  it('the guard sees a coupling when one exists', async () => {
    await db.query(`CREATE FUNCTION public.dl10_probe() RETURNS void LANGUAGE sql AS $$ UPDATE public.snags SET title = title WHERE false AND EXISTS (SELECT 1 FROM document_files) $$`);
    try {
      const r = await db.query('SELECT function_name FROM qc_dl10_leaks()');
      expect(r.rows.map((x) => x.function_name)).toContain('dl10_probe');
    } finally {
      await db.query('DROP FUNCTION public.dl10_probe()');
    }
  });

  it('a QC photo changes no task and does not close the snag', async () => {
    const r = await e.api.call('post', `/sites/${siteId}/snags`, { snag_type_id: typeId, scope: 'CW', title: 'DL-10', severity: 'minor' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const id = r.body.id as string;
    const tasks = async () => (await db.query(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id::text), '')) AS h FROM task_instances t`)).rows[0].h as string;
    const before = await tasks();
    const up = await e.api.call('post', `/snags/${id}/photos`).attach('file', jpegWithExif(null), { filename: 'fix.jpg', contentType: 'image/jpeg' });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect(await tasks()).toBe(before);
    const st = (await db.query(`SELECT status::text AS s FROM snags WHERE id = $1`, [id])).rows[0].s as string;
    expect(st).toBe('fix_uploaded'); // the photo only moves it to the review step, a decision of the reviewer closes it
  });
});
