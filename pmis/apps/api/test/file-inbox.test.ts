import type { NestExpressApplication } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin } from './wf-helpers';

/** Migration 10032 (data intake DI-7, M5-4): the file inbox — its setting, its classifier plan, and storing names in the review queue. */
const TAG = randomBytes(3).toString('hex');
const FILE = `inbox-${TAG}.xlsx`;
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

async function inboxFile(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const plan = wb.addWorksheet('Plan');
  plan.addRow(['Weekly delivery']);
  plan.addRow([]);
  plan.addRow(['اسم الموقع', 'الملاحظة']);
  plan.addRow([`Hilltop Relay ${TAG}`, 'تم']);
  plan.addRow([`Valley Site ${TAG}`, 'قيد التنفيذ']);
  plan.addRow(['Total', null]);
  plan.addRow([]);
  plan.addRow([]);
  plan.addRow(['Contractor', 'Phone']);
  plan.addRow([`Alpha Builders ${TAG}`, '0911']);
  const dem = wb.addWorksheet('Demands');
  dem.addRow(['Demand', 'Owner']);
  dem.addRow([`New coverage ${TAG}`, 'Ali']);
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

function uploadInbox(api: Api, buf: Buffer, name: string, dry: boolean) {
  const t = api.raw('post', `/import-intake/inbox${dry ? '?dry=1' : ''}`);
  if (api.csrf) t.set('X-CSRF-Token', api.csrf);
  return t.attach('file', buf, { filename: name, contentType: 'application/octet-stream' });
}

const settingBody = (cur: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  enabled: cur.enabled, min_score: cur.min_score, max_file_mb: cur.max_file_mb, max_tables: cur.max_tables, max_rows: cur.max_rows,
  rules: cur.rules, reason: 'test the inbox', ...over,
});

describe('file inbox (DI-7)', () => {
  it('the setting reads its defaults, and a plan is allowed while the inbox is off but storing is not', async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call('get', '/settings/imports/inbox');
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ enabled: false, min_score: 2, max_file_mb: 5, max_tables: 20, max_rows: 5000, can_edit: true });
    expect((cur.body.rules as { kind: string }[]).map((r) => r.kind)).toEqual(['site', 'contractor', 'user', 'demand', 'project']);
    const viewer = await actor(app, db, { grants: G('templates', 'view'), regions: null, modules: null });
    expect((await viewer.api.call('get', '/settings/imports/inbox')).status).toBe(200);
    expect((await viewer.api.call('put', '/settings/imports/inbox', settingBody(cur.body), { 'If-Match': `"${cur.body.version}"` })).status).toBe(403);
    const buf = await inboxFile();
    const dry = await uploadInbox(admin.api, buf, FILE, true);
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ file_name: FILE, enabled: false, stored: null, audit: null });
    expect(dry.body.tables).toHaveLength(3);
    const store = await uploadInbox(admin.api, buf, FILE, false);
    expect(store.status).toBe(422);
  });

  it('the setting refuses bad values and a stale version, and only an admin changes it', async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call('get', '/settings/imports/inbox');
    expect((await admin.api.call('put', '/settings/imports/inbox', settingBody(cur.body, { min_score: 0 }), { 'If-Match': `"${cur.body.version}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/imports/inbox', settingBody(cur.body, { max_file_mb: 9 }), { 'If-Match': `"${cur.body.version}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/imports/inbox', settingBody(cur.body, { rules: [{ kind: 'site', words: ['site'] }, { kind: 'site', words: ['x'] }] }), { 'If-Match': `"${cur.body.version}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/imports/inbox', settingBody(cur.body, { rules: [] }), { 'If-Match': `"${cur.body.version}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/imports/inbox', settingBody(cur.body, { enabled: true }), { 'If-Match': '"99999"' })).status).toBe(412);
    const ok = await admin.api.call('put', '/settings/imports/inbox', settingBody(cur.body, { enabled: true }), { 'If-Match': `"${cur.body.version}"` });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ enabled: true });
    expect(ok.body.version).not.toBe(cur.body.version);
  });

  it('shows the plan with score and kind, and stores the site, contractor and user names in the queue', async () => {
    const admin = await plainAdmin(app, db);
    const buf = await inboxFile();
    const dry = await uploadInbox(admin.api, buf, FILE, true);
    expect(dry.status).toBe(200);
    expect(dry.body.tables).toHaveLength(3);
    const site = dry.body.tables.find((t: { sheet: string }) => t.sheet === 'Plan' && t.header_row === 3);
    expect(site).toMatchObject({ kind: 'site', score: 3, staged: true, names: [`Hilltop Relay ${TAG}`, `Valley Site ${TAG}`] });
    const contractor = dry.body.tables.find((t: { header_row: number }) => t.header_row === 9);
    expect(contractor).toMatchObject({ kind: 'contractor', score: 3, staged: true, names: [`Alpha Builders ${TAG}`] });
    const demand = dry.body.tables.find((t: { sheet: string }) => t.sheet === 'Demands');
    expect(demand).toMatchObject({ kind: 'demand', staged: false, names: [`New coverage ${TAG}`] });
    expect(demand.note).toContain('PMO-02');
    expect(dry.body.totals).toMatchObject({ tables: 3, planned: 2, names: 4 });

    const stored = await uploadInbox(admin.api, buf, FILE, false);
    expect(stored.status).toBe(200);
    expect(stored.body.stored).toMatchObject([{ kind: 'site', staged: 2 }, { kind: 'contractor', staged: 1 }]);
    expect(stored.body.audit).toBe(`inbox stored 3 names from file ${FILE}`);
    const queue = await admin.api.call('get', `/import-intake?batch=${encodeURIComponent(`inbox/${FILE}`)}`);
    expect(queue.body.items).toHaveLength(3);
    expect(queue.body.items.map((r: { value: string }) => r.value).sort()).toEqual(
      [`Alpha Builders ${TAG}`, `Hilltop Relay ${TAG}`, `Valley Site ${TAG}`].sort());
    const audit = await q<{ reason: string }>(db, `SELECT reason FROM audit_log WHERE action = 'inbox_stored' AND entity_id = $1`, [FILE]);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.reason).toBe(`inbox stored 3 names from file ${FILE}`);
  });

  it('refuses a file that is not an .xlsx, and a file larger than the setting', async () => {
    const admin = await plainAdmin(app, db);
    const notXlsx = await uploadInbox(admin.api, Buffer.from('not a zip'), 'notes.txt', true);
    expect(notXlsx.status).toBe(422);
    const cur = await admin.api.call('get', '/settings/imports/inbox');
    const small = await admin.api.call('put', '/settings/imports/inbox', settingBody(cur.body, { max_file_mb: 1 }), { 'If-Match': `"${cur.body.version}"` });
    expect(small.status).toBe(200);
    const buf = await inboxFile();
    const big = await uploadInbox(admin.api, Buffer.concat([buf, Buffer.alloc(1024 * 1024)]), FILE, true);
    expect(big.status).toBe(413);
    const back = await admin.api.call('put', '/settings/imports/inbox', settingBody(small.body, { max_file_mb: 5 }), { 'If-Match': `"${small.body.version}"` });
    expect(back.status).toBe(200);
  });
});
