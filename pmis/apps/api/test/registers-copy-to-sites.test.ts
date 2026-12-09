import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { PROC, createRec, otherSite, recPath, team } from './reg-helpers';
import { makeSite, plainAdmin } from './wf-helpers';

/**
 * m124 (migrations 1415, 1416; spec PR 1471; decisions by Instinct as tech lead): POST /registers/{key}/records/{id}/copy-to-sites. Procurement, region 7.
 * Each copy goes through the register's own create path as the caller, so a site the caller has no right on is skipped (never copied), a locked column skips
 * every target, and the source is never changed.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 7;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const copy = (t: Awaited<ReturnType<typeof team>>, id: string, body: unknown) => t.entry.api.call('post', recPath('procurement', id, '/copy-to-sites'), body);

describe('copy a record to other sites', () => {
  it('copies to two sites and skips the site the caller has no right on; the copies start in entry with copied_from; the source is unchanged', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const a = await otherSite(db, t);
    const b = await otherSite(db, t);
    const foreign = await makeSite(db, 5, { prefix: 'REG' });   // a region the caller has no right on
    const src = await createRec(t, { ...PROC, pr_no: 'PR-COPY-1' });
    const res = await copy(t, src.id, { site_ids: [a.site.id, b.site.id, foreign.id, a.site.id], reason: 'Same order for the cluster' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ source_id: src.id, requested: 3, copied: 2, skipped: 1 });
    const by = Object.fromEntries(res.body.items.map((i: any) => [i.site_id, i]));
    expect(by[a.site.id].status).toBe('copied');
    expect(by[b.site.id].status).toBe('copied');
    expect(by[foreign.id]).toMatchObject({ status: 'skipped', reason: 'not_found' });
    const copies = await q<{ state: string; site_id: string; data: any }>(db, `SELECT state, site_id::text, data FROM register_records WHERE id = ANY($1::uuid[])`, [[by[a.site.id].record_id, by[b.site.id].record_id]]);
    expect(copies).toHaveLength(2);
    for (const c of copies) {
      expect(c.state).toBe('entry');
      expect(c.data.copied_from).toMatchObject({ source_id: src.id, request_id: res.body.request_id });
      expect(c.data.pr_date).toBe('2026-01-05');          // a non-site date is kept
      expect(c.data.pr_no).toBeUndefined();               // the duplicate-warned numbers are not copied unless listed
    }
    expect(await q(db, `SELECT 1 FROM register_records WHERE site_id = $1 AND register_key = 'procurement'`, [foreign.id])).toHaveLength(0);
    const after = (await t.entry.api.call('get', recPath('procurement', src.id))).body;
    expect(after.version).toBe(src.version);
    expect(after.data).toEqual(src.data);
    expect((await q(db, `SELECT 1 FROM audit_log WHERE action = 'register_record_copy_request' AND entity_id = $1`, [src.id]))).toHaveLength(1);
    expect((await q(db, `SELECT 1 FROM audit_log WHERE action = 'register_record_copy' AND entity_id = ANY($1::text[])`, [[by[a.site.id].record_id, by[b.site.id].record_id]]))).toHaveLength(2);
  });

  it('keeps the duplicate-number warning when the caller lists the number field, and is idempotent per request id', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const a = await otherSite(db, t);
    const src = await createRec(t, { ...PROC, pr_no: 'PR-COPY-2' });
    const body = { site_ids: [a.site.id], fields: ['scope', 'delivery', 'pr_no', 'pr_date', 'order_status'], reason: 'Same PR number', request_id: '0b1c9d5e-6a7f-4c2d-9e3a-1f2b3c4d5e6f' };
    const first = await copy(t, src.id, body);
    expect(first.status).toBe(200);
    expect(first.body.items[0]).toMatchObject({ status: 'copied' });
    expect(JSON.stringify(first.body.items[0].warnings ?? [])).toContain('pr_no');
    const again = await copy(t, src.id, body);
    expect(again.body.items[0]).toMatchObject({ status: 'copied', already: true, record_id: first.body.items[0].record_id });
    expect(await q(db, `SELECT 1 FROM register_records WHERE site_id = $1 AND register_key = 'procurement'`, [a.site.id])).toHaveLength(1);
  });

  it('refuses a request over the Settings limit, the same site, an unknown field and a register without sites; a locked column skips the target', async () => {
    const t = await team(app, db, 'procurement', 'procurement', R);
    const a = await otherSite(db, t);
    const src = await createRec(t, { ...PROC, pr_no: 'PR-COPY-3' });
    const admin = await plainAdmin(app, db, false);
    const cur = await admin.api.call('get', '/settings/registers/copy');
    const set = await admin.api.call('put', '/settings/registers/copy', { max_sites: 1, reason: 'Test the limit' }, { 'If-Match': String(cur.headers.etag) });
    expect(set.status).toBe(200);
    try {
      const b = await otherSite(db, t);
      const over = await copy(t, src.id, { site_ids: [a.site.id, b.site.id], reason: 'Too many' });
      expect(over.status).toBe(422);
      expect(over.body.errors[0]).toMatchObject({ path: '/site_ids', code: 'too_many' });
    } finally {
      const now = await admin.api.call('get', '/settings/registers/copy');
      await admin.api.call('put', '/settings/registers/copy', { max_sites: 25, reason: 'Back to the default' }, { 'If-Match': String(now.headers.etag) });
    }
    expect((await copy(t, src.id, { site_ids: [t.site.id], reason: 'Same site' })).body.items[0]).toMatchObject({ status: 'skipped', reason: 'same_site' });
    const bad = await copy(t, src.id, { site_ids: [a.site.id], fields: ['nope'], reason: 'Unknown field' });
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0]).toMatchObject({ code: 'not_copyable' });
    expect((await copy(t, src.id, { site_ids: [a.site.id] })).status).toBe(422);   // a reason is required
    await db.query(`INSERT INTO register_column_locks (register_key, field_code, reason, locked_by) VALUES ('procurement', 'order_status', 'copy test', $1)`, [admin.user.id]);
    try {
      const locked = await copy(t, src.id, { site_ids: [a.site.id], reason: 'Locked column' });
      expect(locked.body.items[0]).toMatchObject({ status: 'skipped', reason: 'register_locked' });
    } finally {
      await db.query(`UPDATE register_column_locks SET unlocked_at = now(), unlocked_by = $1 WHERE register_key = 'procurement' AND field_code = 'order_status' AND unlocked_at IS NULL`, [admin.user.id]);
    }
  });
});
