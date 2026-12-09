import type { NestExpressApplication } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import type { Client as PgClient } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, delegate, loggedIn, makeUser, startApp, superDb } from './helpers';
import { day } from './tpl-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';
import { G } from './reg-helpers';

/**
 * Migration 0492 (owner decision D49 part 3, 2026-11-27): the upload policy of the imports. The setting imports.upload_policy is enforce (default, no behaviour
 * change) or accept_incomplete. With accept_incomplete the apply of a Master import run opens the sites of the file first through the door of the screens
 * (site_workflow_locks_set: unlock right, reason, step-up, audit per site). Synthetic data only. Region 6.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 6;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '"enforce"'::jsonb WHERE key = 'imports.upload_policy'`);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const policy = async (): Promise<unknown> => (await q<{ value: unknown }>(db, `SELECT value FROM settings WHERE key = 'imports.upload_policy'`))[0]?.value;

describe('Settings, Imports: the upload policy setting', () => {
  it('every signed-in user reads it (default enforce); only a System Admin may edit; a change is validated, audited and refused when it is the same value', async () => {
    const admin = await plainAdmin(app, db, false);
    const plain: Actor = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    const rp = await plain.api.call('get', '/settings/imports/upload-policy');
    expect(rp.status).toBe(200);
    expect(rp.body).toMatchObject({ policy: 'enforce', default_policy: 'enforce', policies: ['enforce', 'accept_incomplete', 'valid_rows_only', 'ask_authorized_uploader'], can_edit: false });
    expect((await new Api(app).raw('get', '/settings/imports/upload-policy')).status).toBe(401);
    const cur = await admin.api.call('get', '/settings/imports/upload-policy');
    expect(cur.body).toMatchObject({ policy: 'enforce', can_edit: true });

    const denied = await plain.api.call('put', '/settings/imports/upload-policy', { policy: 'accept_incomplete', reason: 'I want it' }, { 'If-Match': etag(cur) });
    expect(denied.status).toBe(403);
    expect(await policy()).toBe('enforce');

    expect((await admin.api.call('put', '/settings/imports/upload-policy', { policy: 'accept_incomplete', reason: 'no tag' })).status).toBe(428);
    for (const bad of [{ policy: 'accept_incomplete' }, { policy: 'accept_incomplete', reason: 'ab' }, { policy: 'accept_incomplete', reason: 'extra key', mode: 'x' }]) {
      const r = await admin.api.call('put', '/settings/imports/upload-policy', bad, { 'If-Match': etag(cur) });
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    const same = await admin.api.call('put', '/settings/imports/upload-policy', { policy: 'enforce', reason: 'same value' }, { 'If-Match': etag(cur) });
    expect(same.status).toBe(409);

    const ok = await admin.api.call('put', '/settings/imports/upload-policy', { policy: 'accept_incomplete', reason: 'Historical sheets arrive incomplete' }, { 'If-Match': etag(cur) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ policy: 'accept_incomplete', updated_by: { id: admin.user.id } });
    expect(await policy()).toBe('accept_incomplete');
    const a = await q<{ before: any; after: any; reason: string; actor_id: string }>(db,
      `SELECT before, after, reason, actor_id::text AS actor_id FROM audit_log WHERE action = 'imports_upload_policy_update' ORDER BY id DESC LIMIT 1`);
    expect(a[0]).toMatchObject({ actor_id: admin.user.id, reason: 'Historical sheets arrive incomplete', before: { policy: 'enforce' }, after: { policy: 'accept_incomplete' } });
    const vro = await admin.api.call('put', '/settings/imports/upload-policy', { policy: 'valid_rows_only', reason: 'Apply only the valid rows' }, { 'If-Match': etag(ok) });
    expect(vro.status, JSON.stringify(vro.body)).toBe(200);
    expect(await policy()).toBe('valid_rows_only');
    const back = await admin.api.call('put', '/settings/imports/upload-policy', { policy: 'enforce', reason: 'Back to the default' }, { 'If-Match': etag(vro) });
    expect(back.status).toBe(200);
    expect(await policy()).toBe('enforce');
  });
});

type Cell = string | number | Date | { formula: string; result: string | number } | null;
async function masterFile(masterRows: Record<string, Cell>[]): Promise<Buffer> {
  const cols = await q<{ letter: string; group_top: string | null; group_mid: string | null; name: string | null }>(db, 'SELECT letter, group_top, group_mid, name FROM master_columns WHERE is_active ORDER BY ord');
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Guide').getCell('A1').value = 'Guide';
  const ws = wb.addWorksheet('Master');
  for (const c of cols) {
    ws.getCell(`${c.letter}1`).value = c.group_top ?? null;
    ws.getCell(`${c.letter}2`).value = c.group_mid ?? null;
    ws.getCell(`${c.letter}3`).value = c.name ?? null;
  }
  masterRows.forEach((r, i) => {
    for (const [L, v] of Object.entries(r)) {
      const cell = ws.getCell(`${L}${5 + i}`);
      cell.value = v as ExcelJS.CellValue;
      if (v instanceof Date) cell.numFmt = 'yyyy-mm-dd';
    }
  });
  const st = wb.addWorksheet('Setting');
  st.getCell('I1').value = 'Project Staff';
  ['Name', 'Role', 'Region', 'Status'].forEach((h, i) => { st.getCell(2, 9 + i).value = h; });
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
const uploadMaster = (api: Api, buf: Buffer): request.Test => {
  const r = api.raw('post', '/master-import/runs');
  if (api.csrf) r.set('X-CSRF-Token', api.csrf);
  return r.attach('file', buf, { filename: 'PMIS_Site_Master.xlsx', contentType: 'application/octet-stream' });
};
const locks = async (siteId: string) => (await q<{ l: boolean }>(db, 'SELECT workflow_locks AS l FROM sites WHERE id = $1', [siteId]))[0]!.l;

/** Another test file (custom-registers) adds a master column to the shared test DB, which bumps the TPL-MASTER version between building the file and the call.
    The refusal is then outdated_version, not a defect: build the file again from the current columns and go once more (one retry only, so a real refusal still fails). */
const outdated = (r: { status: number; body: any }) => r.status === 422 && r.body?.code === 'template_rejected' && r.body?.reason === 'outdated_version';
async function uploadAndApply(admin: Actor, p: string, rows: Record<string, Cell>[]) {
  let up: request.Response | undefined;
  let res: { status: number; body: any } | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    up = await uploadMaster(admin.api, await masterFile(rows));
    if (attempt === 0 && outdated(up)) continue;
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    res = await admin.api.call('post', `/master-import/runs/${up.body.id}/apply`, { mode: 'draft', reason: `Apply under ${p}` }, { 'If-Match': `"${up.body.version}"` });
    if (attempt === 0 && outdated(res)) continue;
    break;
  }
  return res!;
}

describe('The Master import apply reads the upload policy', () => {
  const applyWith = async (admin: Actor, p: 'enforce' | 'accept_incomplete' | 'valid_rows_only', code: string) => {
    await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'imports.upload_policy'`, [JSON.stringify(p)]);
    return uploadAndApply(admin, p, [{ A: 1, B: code, AO: day('2026-02-10') }]);
  };

  it('enforce leaves the site locked; accept_incomplete opens it with an audit row', async () => {
    const admin = await plainAdmin(app, db);
    const keep = await makeSite(db, R, { prefix: 'UPE', status: 'not_started' });
    await makeTask(db, keep, 'MS1', 'approved', { actualDate: '2026-01-05' });
    const open = await makeSite(db, R, { prefix: 'UPA', status: 'not_started' });
    await makeTask(db, open, 'MS1', 'approved', { actualDate: '2026-01-05' });
    expect(await locks(keep.id)).toBe(true);
    expect(await locks(open.id)).toBe(true);

    const e = await applyWith(admin, 'enforce', keep.code);
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(await locks(keep.id)).toBe(true);

    const a = await applyWith(admin, 'accept_incomplete', open.code);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(await locks(open.id)).toBe(false);
    const au = await q<{ reason: string; actor_id: string }>(db, `SELECT reason, actor_id::text AS actor_id FROM audit_log WHERE action = 'site_workflow_locks_set' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [open.id]);
    expect(au[0]!.actor_id).toBe(admin.user.id);
    expect(au[0]!.reason).toContain('Upload policy accept incomplete');
  });

  it('valid_rows_only applies the valid row, leaves out the formula row with its reason code, does not open sites; the download lists it', async () => {
    const admin = await plainAdmin(app, db);
    const good = await makeSite(db, R, { prefix: 'UVG', status: 'not_started' });
    await makeTask(db, good, 'MS1', 'approved', { actualDate: '2026-01-05' });
    const bad = await makeSite(db, R, { prefix: 'UVB', status: 'not_started' });
    await makeTask(db, bad, 'MS1', 'approved', { actualDate: '2026-01-05' });
    await db.query(`UPDATE settings SET value = '"valid_rows_only"'::jsonb WHERE key = 'imports.upload_policy'`);
    const file = await masterFile([{ A: 1, B: good.code, AO: day('2026-02-10') }, { A: 2, B: bad.code, AO: { formula: '1+1', result: 2 } }]);
    const up = await uploadMaster(admin.api, file);
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const r = await admin.api.call('post', `/master-import/runs/${up.body.id}/apply`, { mode: 'draft', reason: 'Apply the valid rows only' }, { 'If-Match': `"${up.body.version}"` });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const sk = (r.body.outcome?.skipped_rows ?? []) as { key: string; code: string }[];
    expect(r.body.outcome?.valid_rows_only).toBe(true);
    expect(sk.map((x) => x.key)).toEqual([bad.code]);
    expect(sk[0]!.code).toBe('formula_not_allowed');
    expect(await q(db, `SELECT 1 FROM import_batch_rows WHERE action = 'error' AND row_key = $1`, [bad.code])).toHaveLength(0);
    expect(await locks(good.id)).toBe(true);   // sites are not opened by this policy
    const ex = await admin.api.raw('get', `/master-import/runs/${up.body.id}/export`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(ex.body as unknown as ExcelJS.Buffer);
    expect(wb.getWorksheet('Skipped rows')).toBeTruthy();
  });
});

describe('Upload policy ask_authorized_uploader (6050)', () => {
  it('can be set (audited); the apply asks before it opens locked sites, then opens them with an audit row; a file without locked sites needs no confirmation', async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call('get', '/settings/imports/upload-policy');
    const set = await admin.api.call('put', '/settings/imports/upload-policy', { policy: 'ask_authorized_uploader', reason: 'Ask before opening locked sites' }, { 'If-Match': etag(cur) });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(await policy()).toBe('ask_authorized_uploader');
    const a = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE action = 'imports_upload_policy_update' ORDER BY id DESC LIMIT 1`);
    expect(a[0]!.after).toMatchObject({ policy: 'ask_authorized_uploader' });

    const site = await makeSite(db, R, { prefix: 'UAQ', status: 'not_started' });
    await makeTask(db, site, 'MS1', 'approved', { actualDate: '2026-01-05' });
    expect(await locks(site.id)).toBe(true);
    const up = await uploadMaster(admin.api, await masterFile([{ A: 1, B: site.code, AO: day('2026-02-10') }]));
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const url = `/master-import/runs/${up.body.id}/apply`;
    const hdr = { 'If-Match': `"${up.body.version}"` };
    const ask = await admin.api.call('post', url, { mode: 'draft', reason: 'Apply, ask first' }, hdr);
    expect(ask.status, JSON.stringify(ask.body)).toBe(409);
    expect(ask.body).toMatchObject({ needs: 'accept_locked_sites', count: 1, locked_sites: [site.code] });
    expect(await locks(site.id)).toBe(true);
    const ok = await admin.api.call('post', url, { mode: 'draft', reason: 'Apply, accepted', accept_locked_sites: true }, hdr);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await locks(site.id)).toBe(false);
    const au = await q<{ reason: string; actor_id: string }>(db, `SELECT reason, actor_id::text AS actor_id FROM audit_log WHERE action = 'site_workflow_locks_set' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [site.id]);
    expect(au[0]!.actor_id).toBe(admin.user.id);
    expect(au[0]!.reason).toContain('Upload policy ask authorized uploader');

    const open = await makeSite(db, R, { prefix: 'UAO', status: 'not_started' });
    await db.query('UPDATE sites SET workflow_locks = false WHERE id = $1', [open.id]);
    const up2 = await uploadMaster(admin.api, await masterFile([{ A: 1, B: open.code, AO: day('2026-02-10') }]));
    expect(up2.status, JSON.stringify(up2.body)).toBe(201);
    const free = await admin.api.call('post', `/master-import/runs/${up2.body.id}/apply`, { mode: 'draft', reason: 'No locked site' }, { 'If-Match': `"${up2.body.version}"` });
    expect(free.status, JSON.stringify(free.body)).toBe(200);
  });

  it('a delegate without the unlock right does not fail: the upload is held (9555); a decider accepts it (the run applies) or rejects it; the requester withdraws', async () => {
    const admin = await plainAdmin(app, db);
    const set = await admin.api.call('put', '/settings/imports/upload-policy', { policy: 'ask_authorized_uploader', reason: 'Ask before opening locked sites' }, { 'If-Match': etag(await admin.api.call("get", "/settings/imports/upload-policy")) });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const dg = await makeUser(db, { assigned: true });
    await delegate(db, dg.id, [['templates', 'view'], ['templates', 'administer'], ['templates', 'import']]);
    const dgApi = await loggedIn(app, dg);
    await dgApi.stepUp(dg.password);
    const site = await makeSite(db, R, { prefix: 'UAD', status: 'not_started' });
    await makeTask(db, site, 'MS1', 'approved', { actualDate: '2026-01-05' });
    const up = await uploadMaster(dgApi, await masterFile([{ A: 1, B: site.code, AO: day('2026-02-10') }]));
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const r = await dgApi.call('post', `/master-import/runs/${up.body.id}/apply`, { mode: 'draft', reason: 'Try', accept_locked_sites: true }, { 'If-Match': `"${up.body.version}"` });
    // held instead of refused: the API answers held with the held row's id; the site stays locked; the requester sees their request
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ held: true, run_id: up.body.id, locked_sites: [site.code] });
    expect(await locks(site.id)).toBe(true);
    const heldId = r.body.held_id as string;
    const mine = await dgApi.call('get', '/master-import/held-uploads');
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect((mine.body as { items: { id: string; state: string; run_id: string }[] }).items.filter((h) => h.id === heldId)).toMatchObject([{ state: 'held', run_id: up.body.id }]);

    // only a decider decides: the requester cannot accept or reject their own request
    const self = await dgApi.call('post', `/master-import/held-uploads/${heldId}/decide`, { action: 'accept', reason: 'Self accept' });
    expect(self.status, JSON.stringify(self.body)).toBe(403);

    // a decider rejects: the run stays previewed and locked, the row carries the note and the decider, and an audit row records it
    const rej = await admin.api.call('post', `/master-import/held-uploads/${heldId}/decide`, { action: 'reject', reason: 'Wrong week', note: 'Upload again on Friday' });
    expect(rej.status, JSON.stringify(rej.body)).toBe(200);
    expect((rej.body as any).decision).toMatchObject({ run_id: up.body.id, requested_by: dg.id });
    expect(await locks(site.id)).toBe(true);
    const h1 = await q<{ state: string; note: string; decided_by: string }>(db, 'SELECT state, note, decided_by::text AS decided_by FROM import_held_uploads WHERE id = $1', [heldId]);
    expect(h1[0]).toMatchObject({ state: 'rejected', note: 'Wrong week', decided_by: admin.user.id });
    expect(await q(db, `SELECT 1 FROM audit_log WHERE action = 'reject' AND entity_type = 'import_held_upload' AND entity_id = $1`, [heldId])).toHaveLength(1);

    // hold again, then the requester withdraws it
    const up2 = await uploadMaster(dgApi, await masterFile([{ A: 1, B: site.code, AO: day('2026-02-10') }]));
    const r2 = await dgApi.call('post', `/master-import/runs/${up2.body.id}/apply`, { mode: 'draft', reason: 'Try again', accept_locked_sites: true }, { 'If-Match': `"${up2.body.version}"` });
    expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    expect(r2.body.held).toBe(true);
    const wd = await dgApi.call('post', `/master-import/held-uploads/${r2.body.held_id}/withdraw`, { reason: 'Sent the wrong file' });
    expect(wd.status, JSON.stringify(wd.body)).toBe(200);
    const h2 = await q<{ state: string }>(db, 'SELECT state FROM import_held_uploads WHERE id = $1', [r2.body.held_id]);
    expect(h2[0]!.state).toBe('withdrawn');

    // hold once more, a decider accepts: the locked sites open and the run applies under the rules of accept_incomplete
    const up3 = await uploadMaster(dgApi, await masterFile([{ A: 1, B: site.code, AO: day('2026-02-10') }]));
    const r3 = await dgApi.call('post', `/master-import/runs/${up3.body.id}/apply`, { mode: 'draft', reason: 'Third try', accept_locked_sites: true }, { 'If-Match': `"${up3.body.version}"` });
    expect(r3.body.held).toBe(true);
    const acc = await admin.api.call('post', `/master-import/held-uploads/${r3.body.held_id}/decide`, { action: 'accept', reason: 'Reviewed, good to go' });
    expect(acc.status, JSON.stringify(acc.body)).toBe(200);
    expect(await locks(site.id)).toBe(false);
    const runAfter = await q<{ status: string }>(db, 'SELECT status FROM master_reconciliation_runs WHERE id = $1', [up3.body.id]);
    expect(runAfter[0]!.status).toBe('applied');
    const h3 = await q<{ state: string }>(db, 'SELECT state FROM import_held_uploads WHERE id = $1', [r3.body.held_id]);
    expect(h3[0]!.state).toBe('accepted');
    expect(await q(db, `SELECT 1 FROM audit_log WHERE action = 'accept' AND entity_type = 'import_held_upload' AND entity_id = $1`, [r3.body.held_id])).toHaveLength(1);
    // the decided rows are closed to further decisions
    const again = await admin.api.call('post', `/master-import/held-uploads/${r3.body.held_id}/decide`, { action: 'reject', reason: 'Change my mind' });
    expect(again.status, JSON.stringify(again.body)).toBe(400);
  });
});
