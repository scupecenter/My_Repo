import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkAnswers, type FieldForm } from '../src/field-forms/field-forms.service';
import { q } from './calc-helpers';
import { Api, beginAs, delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/** Offline field forms (migration 1496, contract 0.15.1496): the kinds are the setting field.forms; a filled form is one idempotent row. The suite puts the setting back at the end. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let viewer: Actor;
let outsider: Actor;
let regDelegate: Actor;
let siteId: string;
const REASON = 'Field forms test';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const KIND = { code: 'handover', name_en: 'Handover', name_ar: 'تسليم', enabled: true, signature: true, fields: [
  { key: 'note', label_en: 'Note', label_ar: '', type: 'text', required: true, options: [] },
  { key: 'state', label_en: 'State', label_ar: '', type: 'choice', required: false, options: ['good', 'bad'] },
  { key: 'qty', label_en: 'Qty', label_ar: '', type: 'number', required: false, options: [] },
] };
const PLAIN = { ...KIND, code: 'plain', signature: false, fields: [KIND.fields[0]] };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  // an existing seeded region, not the site's region 5: no new region row, so the shared database keeps its 7 seeded regions
  outsider = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [6], modules: null });
  regDelegate = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, regDelegate.user.id, [['settings', 'edit']], [5]);
  siteId = (await makeSite(db, 5)).id;
});
afterAll(async () => {
  await db.query(`DELETE FROM field_form_qc_points WHERE site_id = $1`, [siteId]).catch(() => undefined);
  await db.query(`DELETE FROM register_records WHERE register_key = 'quality' AND record_type = 'ncr' AND site_id = $1`, [siteId]).catch(() => undefined);
  await db.query(`DELETE FROM snags WHERE site_id = $1`, [siteId]).catch(() => undefined);
  await db.query(`DELETE FROM field_form_photos WHERE submission_id IN (SELECT id FROM field_form_submissions WHERE site_id = $1)`, [siteId]).catch(() => undefined);
  await db.query(`DELETE FROM field_form_submissions WHERE site_id = $1`, [siteId]).catch(() => undefined);
  await db.query(`UPDATE settings SET value = '{"forms":[]}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'field.forms'`);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/field-forms');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/field-forms', body, tag === undefined ? {} : { 'If-Match': tag });
const send = (who: Actor, over: Record<string, unknown> = {}, site = siteId) => who.api.call('post', `/sites/${site}/field-forms`, {
  client_id: uuid(1), form_code: 'handover', answers: { note: 'ok' }, signature: PNG, signer_name: 'Ali', captured_at: new Date().toISOString(), ...over,
});

describe('checkAnswers', () => {
  const f = KIND as unknown as FieldForm;
  it('needs the required field, refuses an unknown key, a wrong type and an unlisted choice', () => {
    expect(checkAnswers(f, { note: 'x' })).toEqual([]);
    expect(checkAnswers(f, {}).map((e) => e.code)).toEqual(['required']);
    expect(checkAnswers(f, { note: 'x', other: 1 }).map((e) => e.code)).toEqual(['unknown_field']);
    expect(checkAnswers(f, { note: 'x', qty: '3' }).map((e) => e.code)).toEqual(['invalid']);
    expect(checkAnswers(f, { note: 'x', state: 'weird' }).map((e) => e.code)).toEqual(['invalid']);
  });
});

describe('GET and PUT /settings/field-forms', () => {
  it('every signed-in user reads the kinds; only an admin or an all-regions settings delegate edits, with If-Match and the step-up', async () => {
    const r = await read(viewer);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ forms: [], can_edit: false });
    expect((await new Api(app).raw('get', '/settings/field-forms')).status).toBe(401);
    const tag = etag(await read(admin));
    const body = { forms: [KIND, PLAIN], reason: REASON };
    expect((await put(viewer, body, tag)).status).toBe(403);
    expect((await put(regDelegate, body, tag)).status).toBe(403);
    expect((await put(admin, body)).status).toBe(428);
    expect((await put(admin, body, '"999"')).status).toBe(412);
    expect((await put(noStep, body, tag)).body.code).toBe('step_up_required');
    for (const bad of [
      { ...body, forms: [KIND, KIND] }, { ...body, forms: [{ ...KIND, fields: [KIND.fields[0], KIND.fields[0]] }] },
      { ...body, forms: [{ ...KIND, fields: [{ ...KIND.fields[1], options: ['one'] }] }] }, { ...body, reason: 'ab' }, { ...body, extra: 1 },
    ]) expect((await put(admin, bad, tag)).status, JSON.stringify(bad)).toBe(422);
  });

  it('saves, audits and refuses the same values again (409)', async () => {
    const cur = await read(admin);
    const ok = await put(admin, { forms: [KIND, PLAIN], reason: REASON }, etag(cur));
    expect(ok.status).toBe(200);
    expect(ok.body.forms).toHaveLength(2);
    // the version is a hash of the value and its change time (settings_etag), not a counter: a write changes it, and the ETag carries the same number
    expect(ok.body.version).not.toBe(cur.body.version);
    expect(etag(ok)).toBe(`"${ok.body.version}"`);
    expect((await put(admin, { forms: [KIND, PLAIN], reason: REASON }, etag(ok))).status).toBe(409);
    const a = await q<{ reason: string }>(db, `SELECT reason FROM audit_log WHERE entity_id = 'field.forms' ORDER BY id DESC LIMIT 1`);
    expect(a[0]?.reason).toBe(REASON);
  });
});

describe('POST and GET /sites/:id/field-forms', () => {
  it('stores a signed form once: a replay with the same client_id returns the first row', async () => {
    const a = await send(viewer);
    expect(a.status).toBe(201);
    expect(a.body.replayed).toBe(false);
    const b = await send(viewer, { answers: { note: 'changed' } });
    expect(b.body).toMatchObject({ id: a.body.id, replayed: true });
    const rows = await q<{ n: string }>(db, `SELECT count(*) AS n FROM field_form_submissions WHERE site_id = $1`, [siteId]);
    expect(Number(rows[0]?.n)).toBe(1);
    const list = await viewer.api.call('get', `/sites/${siteId}/field-forms`);
    expect(list.status).toBe(200);
    expect(list.body.items).toMatchObject([{ id: a.body.id, form_code: 'handover', signed: true, signer_name: 'Ali' }]);
    const sig = await viewer.api.call('get', `/field-forms/${a.body.id}/signature`);
    expect(sig.body).toEqual({ signature: PNG });
  });

  it('refuses a bad form: unknown code, missing signature or signer, a signature on an unsigned kind, a wrong answer, a bad image', async () => {
    for (const over of [
      { form_code: 'nope' }, { signature: null }, { signer_name: null }, { form_code: 'plain', signature: PNG }, { answers: {} }, { answers: { note: 'x', state: 'weird' } },
      { signature: 'data:image/jpeg;base64,AAAA' }, { extra: 1 },
      // item 2: magic bytes — HTML bytes claiming to be a PNG signature are refused
      { signature: `data:image/png;base64,${Buffer.from('<html><script>alert(1)</script></html>').toString('base64')}` },
    ]) expect((await send(viewer, { client_id: uuid(2), ...over })).status, JSON.stringify(over)).toBe(422);
    expect((await send(viewer, { client_id: uuid(3), form_code: 'plain', signature: null, signer_name: null })).status).toBe(201);
  });

  it('is for the view right of the site region, and the signature follows the same right', async () => {
    expect((await send(outsider, { client_id: uuid(4) })).status).toBe(403);
    expect((await outsider.api.call('get', `/sites/${siteId}/field-forms`)).status).toBe(403);
    const id = (await q<{ id: string }>(db, `SELECT id FROM field_form_submissions WHERE site_id = $1 AND signature IS NOT NULL LIMIT 1`, [siteId]))[0]!.id;
    // the signature read answers 404 to a caller without the region (the contract: 404 otherwise, so one form's existence does not leak)
    expect((await outsider.api.call('get', `/field-forms/${id}/signature`)).status).toBe(404);
    expect((await send(viewer, { client_id: uuid(5) }, 'not-a-uuid')).status).toBe(422);
    expect((await new Api(app).raw('post', `/sites/${siteId}/field-forms`)).status).toBe(401);
  });
});

/** Visit checklists with a photo per item (migration 1507, contract 0.15.1507). */
describe('visit checklists (1507)', () => {
  const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  const VISIT = { code: 'visit', name_en: 'Site visit', name_ar: 'زيارة', enabled: true, signature: false, fields: [
    { key: 'fence', label_en: 'Fence', label_ar: '', type: 'check', required: false, options: [], photo: 'required' },
    { key: 'tower', label_en: 'Tower', label_ar: '', type: 'check', required: true, options: [], photo: 'none' },
  ] };
  const visit = (over: Record<string, unknown> = {}) => send(viewer, { client_id: uuid(900 + Math.floor(Math.random() * 90000)), form_code: 'visit', signature: null, signer_name: null, ...over });

  it('checkAnswers reads a check item as ticked or not', () => {
    const f = VISIT as unknown as FieldForm;
    expect(checkAnswers(f, { tower: true })).toEqual([]);
    expect(checkAnswers(f, { tower: 'yes' }).map((e) => e.code)).toEqual(['invalid']);
    expect(checkAnswers(f, { tower: false }).map((e) => e.code)).toEqual(['required']);
  });

  it('saves a check item with a photo setting, refuses a photo setting on another type', async () => {
    const cur = await read(admin);
    const ok = await put(admin, { forms: [VISIT], reason: REASON }, etag(cur));
    expect(ok.status).toBe(200);
    expect(ok.body.forms[0].fields[0]).toMatchObject({ type: 'check', photo: 'required' });
    const bad = { ...VISIT, fields: [{ key: 'a_x', label_en: 'A', label_ar: '', type: 'text', required: false, options: [], photo: 'required' }] };
    expect((await put(admin, { forms: [bad], reason: REASON }, etag(ok))).status).toBe(422);
  });

  it('a ticked item with a required photo needs it; photos only on items that take one; the photo is stored and read in the region only', async () => {
    expect((await visit({ answers: { tower: true, fence: true } })).status).toBe(422);
    expect((await visit({ answers: { tower: true }, photos: { tower: JPG } })).status).toBe(422);
    expect((await visit({ answers: { tower: true, fence: true }, photos: { fence: 'data:image/png;base64,AAAA' } })).status).toBe(422);
    const ok = await visit({ answers: { tower: true, fence: true }, photos: { fence: JPG } });
    expect(ok.status).toBe(201);
    const rows = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM field_form_photos WHERE submission_id = '${ok.body.id}'`);
    expect(rows[0]?.n).toBe('1');
    const list = await viewer.api.call('get', `/sites/${siteId}/field-forms`);
    expect(list.body.items.find((x: any) => x.id === ok.body.id).photo_keys).toEqual(['fence']);
    expect((await viewer.api.call('get', `/field-forms/${ok.body.id}/photos/fence`)).body.photo).toBe(JPG);
    expect((await outsider.api.call('get', `/field-forms/${ok.body.id}/photos/fence`)).status).toBe(404);
    expect((await viewer.api.call('get', `/field-forms/${ok.body.id}/photos/tower`)).status).toBe(404);
  });
});

/** KCP/Smart QC control points (migration 1510, contract 0.15.1510): the
 *  whole database path — a failed point creates its Snag and NCR in the
 *  submission transaction, an optional point is skipped, the decision is
 *  per point by somebody other than the executor, and a reworked
 *  submission links back and can be approved. */
describe('KCP/Smart QC database path (1510)', () => {
  const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  const QUALITY = { enabled: true, independent_approver: true, require_task: false, require_work_order: false,
    require_acceptance: false, decision_sla_days: 3, sample_rate_pct: 100, min_pass_rate_pct: 0,
    max_critical_failed: 0, ai_draft_enabled: true, notify_on_submit: true, notify_on_decision: true };
  let approver: Actor;
  let qcForm: Record<string, unknown>;
  let firstId = '';

  beforeAll(async () => {
    approver = await actor(app, db, { level: 'approve', grants: [...G('sites', 'view'), ...G('quality', 'view', 'approve')], regions: [5], modules: null });
    await db.query(`UPDATE sites SET scope_gecol_power = 'yes', scope_hlc_fiber = 'yes' WHERE id = $1`, [siteId]);
    const existing = await q<{ code: string }>(db,
      `SELECT code FROM snag_types WHERE is_active AND (stream IS NULL OR stream = 'CW') ORDER BY code LIMIT 1`);
    let snagCode = existing[0]?.code;
    if (!snagCode) {
      snagCode = `QCT${Date.now().toString(36).toUpperCase()}`;
      const made = await admin.api.call('post', '/snag-types', {
        code: snagCode, name_en: 'QC control point', name_ar: 'نقطة تحكم', reason: 'test setup',
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
    }
    qcForm = { code: 'kcp_tower', name_en: 'Tower KCP', name_ar: 'نقاط تحكم البرج', enabled: true, signature: false,
      quality: QUALITY, fields: [
        { key: 'anchor', label_en: 'Anchor torque', label_ar: '', type: 'check', required: true, options: [], photo: 'required',
          qc: { kind: 'kcp', severity: 'critical', on_fail: 'snag_ncr', blocking: true,
            measurement: { unit: 'Nm', min: 40, max: 60, required: true }, comment_required_on_fail: true,
            snag_type_code: snagCode, snag_scope: 'CW', ncr_stage: 'CW QC', ncr_target_days: 14 } },
        { key: 'paint', label_en: 'Paint finish', label_ar: '', type: 'check', required: false, options: [], photo: 'required',
          qc: { kind: 'smart_qc', severity: 'minor', on_fail: 'snag', blocking: false, optional: true,
            snag_type_code: snagCode, snag_scope: 'CW' } },
      ] };
  });

  it('saves the QC form; quality on with no point is stored switched off, not trapped', async () => {
    const orphan = { code: 'orphan_qc', name_en: 'Orphan', name_ar: '', enabled: true, signature: false,
      quality: QUALITY, fields: [{ key: 'note', label_en: 'Note', label_ar: '', type: 'text', required: false, options: [] }] };
    const cur = await read(admin);
    const ok = await put(admin, { forms: [qcForm, orphan], reason: REASON }, etag(cur));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.forms.find((f: any) => f.code === 'orphan_qc').quality).toMatchObject({ enabled: false, ai_draft_enabled: true });
    expect(ok.body.forms.find((f: any) => f.code === 'kcp_tower').quality).toMatchObject({ enabled: true });
  });

  it('a failed point creates its Snag and NCR at once; the optional point is skipped; a replay creates nothing twice', async () => {
    const body = { client_id: uuid(770001), form_code: 'kcp_tower',
      answers: { anchor: false, anchor__measurement: 90, anchor__comment: 'Over-torqued' },
      signature: null, signer_name: null, captured_at: new Date().toISOString(), photos: { anchor: JPG } };
    const sent = await viewer.api.call('post', `/sites/${siteId}/field-forms`, body);
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body).toMatchObject({ replayed: false, qc_points: 2, qc_failed: 1, snags_created: 1, ncrs_created: 1 });
    firstId = sent.body.id;
    const points = await q<any>(db,
      `SELECT field_key, result, status, snag_id, ncr_record_id, measurement::float AS measurement
       FROM field_form_qc_points WHERE submission_id = $1 ORDER BY field_key`, [firstId]);
    expect(points).toMatchObject([
      { field_key: 'anchor', result: 'fail', status: 'pending', measurement: 90 },
      { field_key: 'paint', result: 'skipped', status: 'skipped', snag_id: null, ncr_record_id: null },
    ]);
    expect(points[0]!.snag_id).toBeTruthy();
    expect(points[0]!.ncr_record_id).toBeTruthy();
    const snags = await q<any>(db, `SELECT scope, status FROM snags WHERE id = $1 AND site_id = $2`, [points[0]!.snag_id, siteId]);
    expect(snags).toMatchObject([{ scope: 'CW', status: 'open' }]);
    const ncrs = await q<any>(db,
      `SELECT data ->> 'stage' AS stage, data ->> 'result' AS result FROM register_records
       WHERE id = $1 AND register_key = 'quality' AND record_type = 'ncr' AND site_id = $2`, [points[0]!.ncr_record_id, siteId]);
    expect(ncrs).toMatchObject([{ stage: 'CW QC', result: 'Fail' }]);

    const replay = await viewer.api.call('post', `/sites/${siteId}/field-forms`, body);
    expect(replay.body).toMatchObject({ id: firstId, replayed: true, snags_created: 1, ncrs_created: 1 });
    const counts = await q<{ points: string; snags: string; ncrs: string }>(db,
      `SELECT (SELECT count(*) FROM field_form_qc_points WHERE submission_id = $1)::text AS points,
              (SELECT count(*) FROM snags WHERE site_id = $2)::text AS snags,
              (SELECT count(*) FROM register_records WHERE register_key = 'quality' AND record_type = 'ncr' AND site_id = $2)::text AS ncrs`,
      [firstId, siteId]);
    expect(counts[0]).toEqual({ points: '2', snags: '1', ncrs: '1' });
  });

  it('the state, photo, report and AI draft read back; self-approval and approving a failure are refused', async () => {
    const state = await approver.api.call('get', `/field-forms/${firstId}/qc`);
    expect(state.status, JSON.stringify(state.body)).toBe(200);
    expect(state.body.overall).toEqual({ state: 'pending', acceptance_blocked: true });
    expect(state.body.points.find((x: any) => x.key === 'anchor')).toMatchObject({ result: 'fail', status: 'pending' });
    expect((await approver.api.call('get', `/field-forms/${firstId}/photos/anchor`)).body.photo).toBe(JPG);
    const report = await approver.api.call('get', `/sites/${siteId}/field-forms/qc-report`);
    expect(report.body).toMatchObject({ total: 2, fail: 1, skipped: 1, critical_failed: 1, snags_created: 1, ncrs_created: 1 });
    const draft = await approver.api.call('post', `/field-forms/${firstId}/qc-ai-draft`, {});
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    expect(draft.body.text).toContain('anchor');
    expect(draft.body.text).toContain('not a decision');

    const self = await viewer.api.call('post', `/field-forms/${firstId}/qc-decision`,
      { field_key: 'anchor', decision: 'reject', note: 'mine' });
    expect(self.status).toBe(422);
    expect(JSON.stringify(self.body)).toContain('qc_self_approval_forbidden');
    const approveFail = await approver.api.call('post', `/field-forms/${firstId}/qc-decision`,
      { field_key: 'anchor', decision: 'approve' });
    expect(approveFail.status).toBe(422);
    expect(JSON.stringify(approveFail.body)).toContain('qc_failed_point_not_approvable');
    const noNote = await approver.api.call('post', `/field-forms/${firstId}/qc-decision`,
      { field_key: 'anchor', decision: 'rework' });
    expect(noNote.status).toBe(422);
  });

  it('rework, then a linked resubmission that passes and is approved point by point', async () => {
    const rework = await approver.api.call('post', `/field-forms/${firstId}/qc-decision`,
      { field_key: 'anchor', decision: 'rework', note: 'Redo the torque' });
    expect(rework.status, JSON.stringify(rework.body)).toBe(201);
    expect(rework.body.overall.state).toBe('rework');
    expect(rework.body.points.find((x: any) => x.key === 'anchor'))
      .toMatchObject({ status: 'rework', decision_note: 'Redo the torque' });
    const again = await approver.api.call('post', `/field-forms/${firstId}/qc-decision`,
      { field_key: 'anchor', decision: 'reject', note: 'again' });
    expect(again.status).toBe(422);

    const resent = await viewer.api.call('post', `/sites/${siteId}/field-forms`, {
      client_id: uuid(770002), form_code: 'kcp_tower',
      answers: { anchor: true, anchor__measurement: 50, paint: true },
      signature: null, signer_name: null, captured_at: new Date().toISOString(),
      photos: { anchor: JPG, paint: JPG }, links: { rework_of_submission_id: firstId },
    });
    expect(resent.status, JSON.stringify(resent.body)).toBe(201);
    expect(resent.body).toMatchObject({ qc_points: 2, qc_failed: 0, snags_created: 0, ncrs_created: 0 });
    const linked = await q<any>(db,
      `SELECT rework_of_submission_id FROM field_form_qc_points WHERE submission_id = $1 AND field_key = 'anchor'`, [resent.body.id]);
    expect(linked[0]!.rework_of_submission_id).toBe(firstId);

    for (const key of ['anchor', 'paint']) {
      const decided = await approver.api.call('post', `/field-forms/${resent.body.id}/qc-decision`,
        { field_key: key, decision: 'approve' });
      expect(decided.status, JSON.stringify(decided.body)).toBe(201);
    }
    const state = await approver.api.call('get', `/field-forms/${resent.body.id}/qc`);
    expect(state.body.overall).toEqual({ state: 'approved', acceptance_blocked: false });
    expect(state.body.points.every((x: any) => x.status === 'approved')).toBe(true);
  });

  it('the database door refuses a missing qc kind/severity/on_fail/blocking, bad quality types/ranges and a non-numeric measurement limit', async () => {
    const baseField = (qc: Record<string, unknown>) => ({
      code: 'door_qc', name_en: 'Door', name_ar: '', enabled: true, signature: false, quality: QUALITY,
      fields: [{ key: 'anchor', label_en: 'Anchor', label_ar: '', type: 'check', required: true, options: [], photo: 'required', qc }],
    });
    const goodQc = { kind: 'kcp', severity: 'major', on_fail: 'none', blocking: true };
    const cases: Record<string, unknown>[] = [
      baseField({}),
      baseField({ severity: 'major', on_fail: 'none', blocking: true }),
      baseField({ kind: 'kcp', on_fail: 'none', blocking: true }),
      baseField({ kind: 'kcp', severity: 'major', blocking: true }),
      baseField({ kind: 'kcp', severity: 'major', on_fail: 'none' }),
      baseField({ ...goodQc, measurement: { unit: 'Nm', min: 'low', max: 60, required: true } }),
      baseField({ ...goodQc, measurement: { unit: 'Nm', min: null, max: null, required: true } }),
      { ...baseField(goodQc), quality: { ...QUALITY, sample_rate_pct: 150 } },
      { ...baseField(goodQc), quality: { ...QUALITY, decision_sla_days: 'soon' } },
      { ...baseField(goodQc), quality: { ...QUALITY, enabled: 'yes' } },
      { code: 'door_qc', name_en: 'Door', name_ar: '', enabled: true, signature: false, quality: QUALITY, fields: [] },
    ];
    const c = new PgClient({ connectionString: process.env.TEST_DATABASE_URL });
    await c.connect();
    try {
      for (const form of cases) {
        await c.query('BEGIN');
        try {
          await beginAs(c, admin.user.id);
          const err = await c.query(`SELECT admin_set_field_forms($1::jsonb, 'door test', NULL) AS r`,
            [JSON.stringify({ forms: [form] })]).then(() => null, (e: Error) => e);
          expect(err, JSON.stringify(form)).toBeTruthy();
          expect(err!.message).not.toContain('invalid input syntax');
        } finally {
          await c.query('ROLLBACK');
        }
      }
    } finally {
      await c.end();
    }
  });
});
