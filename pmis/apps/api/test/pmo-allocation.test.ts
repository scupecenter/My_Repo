import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * PMO-04 (migration 9669): dated resource allocation by hours or percentages, with skills matching, a request-and-commit workflow,
 * conflict resolution and a simulation that never writes. Region 7 (an existing region, so global region counts stay true). The capacity plan is set for the suite and put back at the end.
 */
const REGION = 7;
// Dates relative to the run day: the simulation window starts today, so fixed
// calendar dates silently fall into the past and totals.over reads 0.
const MONDAY = (() => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7) + 7); return d; })();
const D = (n: number) => { const d = new Date(MONDAY); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const REASON = 'PMO-04 test decision';
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let requester: Actor;
let reader: Actor;
let outsider: Actor;
let siteId: string;
let personId: string;
let capBefore: unknown;
let allocBefore: unknown;

const CAP = {
  skills: [{ code: 'civil', name_en: 'Civil', name_ar: 'مدني' }],
  crews: [{ id: 'c1', region_id: 1, name: 'Crew A', size: 4, skills: ['civil'] }],
  efforts: [{ task_code: 'civil_works', skill: 'civil', person_days: 2 }],
  days_per_week: 5, utilization_pct: 80, horizon_weeks: 6,
};
const SETTINGS = { default_mode: 'hours', default_weekly_hours: 40, over_allocation_pct: 100, request_ttl_days: 7, simulation_weeks: 8, notify_decisions: false, reallocation_enabled: false, reallocation_go_live_weight: 60, reallocation_capacity_weight: 40, reallocation_min_score: 50, reallocation_horizon_weeks: 8 };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const s = await makeSite(db, REGION);
  siteId = s.id;
  admin = await plainAdmin(app, db);
  personId = admin.user.id;
  requester = await actor(app, db, { level: 'entry', grants: G('sites', 'edit'), regions: [REGION], modules: null });
  reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION], modules: null });
  outsider = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });
  capBefore = (await q<{ value: unknown }>(db, `SELECT value FROM settings WHERE key = 'capacity.plan'`))[0]?.value;
  allocBefore = (await q<{ value: unknown }>(db, `SELECT value FROM settings WHERE key = 'pmo.allocation'`))[0]?.value;
  // Set the plan directly: the capacity suite owns the settings door and its audit trail.
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'capacity.plan'`, [JSON.stringify(CAP)]);
});
afterAll(async () => {
  if (capBefore !== undefined) await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'capacity.plan'`, [JSON.stringify(capBefore)]);
  if (allocBefore !== undefined) await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'pmo.allocation'`, [JSON.stringify(allocBefore)]);
  await db.query(`DELETE FROM pmo_allocation_simulation_items WHERE simulation_id IN (SELECT id FROM pmo_allocation_simulations WHERE region_id = ${REGION})`);
  await db.query(`DELETE FROM pmo_allocation_simulations WHERE region_id = ${REGION}`);
  await db.query(`DELETE FROM pmo_qualification_exemptions WHERE skill_code = 'civil'`);
  await db.query(`DELETE FROM pmo_settlements WHERE allocation_id IN (SELECT id FROM pmo_allocations WHERE site_id = $1)`, [siteId]).catch(() => undefined);
  await db.query(`DELETE FROM pmo_allocations WHERE site_id = $1`, [siteId]);
  await db.query(`DELETE FROM notifications WHERE kind = 'pmo_allocation'`);
  await db.query(`DELETE FROM sites WHERE id = $1`, [siteId]);
  await db.end();
  await app.close();
});

const req = (who: Actor, body: unknown) => who.api.call('post', '/pmo/allocations', body);
const base = (over: Record<string, unknown> = {}) => ({
  site_id: siteId, person_id: personId, skill_code: 'civil', mode: 'hours', hours: 80,
  start_date: D(0), end_date: D(11), ...over,
});

describe('pmo allocation', () => {
  it('reads the settings default, refuses bad requests and enforces the region scope', async () => {
    const settings = await reader.api.call('get', '/settings/pmo-allocation');
    expect(settings.status).toBe(200);
    expect(settings.body).toMatchObject({ default_mode: 'hours', default_weekly_hours: 40, over_allocation_pct: 100, request_ttl_days: 7, simulation_weeks: 8, notify_decisions: false, reallocation_enabled: false, reallocation_go_live_weight: 60, reallocation_capacity_weight: 40, reallocation_min_score: 50, reallocation_horizon_weeks: 8 });
    expect((await req(reader, base())).status).toBe(403);
    expect((await req(outsider, base())).status).toBe(403);
    expect((await req(requester, base({ skill_code: 'nope' }))).status).toBe(422);
    expect((await req(requester, base({ person_id: undefined, person_name: undefined }))).status).toBe(422);
    expect((await req(requester, base({ mode: 'percentages', hours: undefined, pct: undefined }))).status).toBe(422);
    expect((await req(requester, base({ end_date: D(-1) }))).status).toBe(422);
  });

  it('requests, commits, blocks an over-allocated commit, resolves it and releases', async () => {
    const a = await req(requester, base());
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ status: 'requested', version: 1 });
    expect(a.body.would_conflict).toEqual([]);
    const aId = a.body.id as string;
    // the requester cannot commit an own request; a lead who did not request it can
    expect((await requester.api.call('post', `/pmo/allocations/${aId}/commit`, { version: 1, reason: REASON })).status).toBe(403);
    expect((await admin.api.call('post', `/pmo/allocations/${aId}/commit`, { version: 1, reason: REASON })).status).toBe(200);
    // a second request over the same weeks would push the person over capacity
    const b = await req(requester, base({ hours: 100, start_date: D(0), end_date: D(4) }));
    expect(b.status).toBe(201);
    expect((b.body.would_conflict as unknown[]).length).toBe(1);
    const bId = b.body.id as string;
    const blocked = await admin.api.call('post', `/pmo/allocations/${bId}/commit`, { version: 1, reason: REASON });
    expect(blocked.status).toBe(422);
    expect(JSON.stringify(blocked.body)).toContain('conflict_over_allocated');
    // stale version is refused
    expect((await admin.api.call('post', `/pmo/allocations/${bId}/resolve`, { version: 99, action: 'move', start_date: D(14), end_date: D(18), reason: REASON })).status).toBe(412);
    // move alone still leaves the week over capacity; reduce then brings it under
    const moved = await admin.api.call('post', `/pmo/allocations/${bId}/resolve`, { version: 1, action: 'move', start_date: D(14), end_date: D(18), reason: REASON });
    expect(moved.status).toBe(200);
    const reduced = await admin.api.call('post', `/pmo/allocations/${bId}/resolve`, { version: 2, action: 'reduce', hours: 30, reason: REASON });
    expect(reduced.status).toBe(200);
    expect(reduced.body).toMatchObject({ start_date: D(14), hours: 30 });
    expect((await admin.api.call('post', `/pmo/allocations/${bId}/commit`, { version: 3, reason: REASON })).status).toBe(200);
    const released = await admin.api.call('post', `/pmo/allocations/${aId}/release`, { version: 2, reason: REASON });
    expect(released.status).toBe(200);
    expect(released.body).toMatchObject({ status: 'released' });
    const list = await reader.api.call('get', `/pmo/allocations?region_id=${REGION}`);
    expect(list.status).toBe(200);
    expect((list.body.items as { status: string }[]).map((x) => x.status).sort()).toEqual(['committed', 'released']);
  });

  it('cancels a request, detects conflicts when capacity shrinks, and checks skills', async () => {
    const c = await req(requester, base({ hours: 10, start_date: D(0), end_date: D(4) }));
    const cId = c.body.id as string;
    const cancelled = await admin.api.call('post', `/pmo/allocations/${cId}/cancel`, { version: 1, reason: REASON });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled' });
    const empty = await reader.api.call('get', `/pmo/allocations/conflicts?region_id=${REGION}`);
    expect(empty.status).toBe(200);
    expect(empty.body.items).toEqual([]);
    // shrink the weekly capacity: the committed 30 hours now exceed it
    const cur = await admin.api.call('get', '/settings/pmo-allocation');
    const tag = String(cur.headers.etag);
    const saved = await admin.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, default_weekly_hours: 10, reason: REASON }, { 'If-Match': tag });
    expect(saved.status).toBe(200);
    const over = await reader.api.call('get', `/pmo/allocations/conflicts?region_id=${REGION}`);
    expect(over.status).toBe(200);
    expect((over.body.items as unknown[]).length).toBeGreaterThan(0);
    const back = await admin.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, default_weekly_hours: 40, reason: REASON }, { 'If-Match': String(saved.headers.etag) });
    expect(back.status).toBe(200);
    const skills = await reader.api.call('get', `/pmo/allocations/skills/${personId}/civil`);
    expect(skills.status).toBe(200);
    expect(skills.body).toMatchObject({ in_plan: true, direct_match: false, competencies: [] });
    const unknown = await reader.api.call('get', `/pmo/allocations/skills/${personId}/nope`);
    expect(unknown.body).toMatchObject({ in_plan: false });
    expect((await reader.api.call('get', `/pmo/allocations/skills/00000000-0000-0000-0000-000000000000/civil`)).status).toBe(404);
  });

  it('simulates without writing and keeps saved simulations', async () => {
    // The simulation window starts today, so the proposal must sit in a future week:
    // D(0) is a Monday at least a week out, D(4) its Friday; 100 hours against a
    // 40-hour week is over capacity.
    const proposal = { site_id: siteId, person_id: personId, skill_code: 'civil', mode: 'hours', hours: 100, start_date: D(0), end_date: D(4) };
    const before = (await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM pmo_allocations WHERE region_id = ${REGION}`))[0]?.n;
    // The simulation window starts today, so the proposal week must stay in the future.
    const monday = new Date();
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) + 7);
    const friday = new Date(monday);
    friday.setUTCDate(friday.getUTCDate() + 4);
    const proposal = { site_id: siteId, person_id: personId, skill_code: 'civil', mode: 'hours', hours: 100, start_date: monday.toISOString().slice(0, 10), end_date: friday.toISOString().slice(0, 10) };
    const sim = await reader.api.call('post', '/pmo/allocations/simulate', {
      region_id: REGION,
      proposals: [proposal],
    });
    expect(sim.status).toBe(200);
    expect(sim.body.totals.over).toBeGreaterThan(0);
    const after = (await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM pmo_allocations WHERE region_id = ${REGION}`))[0]?.n;
    expect(after).toBe(before);
    const saved = await admin.api.call('post', '/pmo/allocation-simulations', {
      name: 'December cover', region_id: REGION,
      proposals: [proposal],
    });
    expect(saved.status).toBe(201);
    const simId = saved.body.id as string;
    const list = await reader.api.call('get', '/pmo/allocation-simulations');
    expect((list.body.items as { id: string }[]).some((x) => x.id === simId)).toBe(true);
    expect((await admin.api.call('put', `/pmo/allocation-simulations/${simId}`, { name: 'December cover', region_id: REGION, version: 99, proposals: [proposal] })).status).toBe(412);
    expect((await admin.api.call('delete', `/pmo/allocation-simulations/${simId}`)).status).toBe(204);
    expect((await reader.api.call('get', `/pmo/allocation-simulations/${simId}`)).status).toBe(404);
  });

  it('previews capacity reallocation only when enabled, ranks by go-live and never writes', async () => {
    const candidates = [
      { site_id: siteId, person_id: personId, skill_code: 'civil', mode: 'hours', hours: 80, start_date: '2027-02-01', end_date: '2027-02-12', go_live_date: '2027-03-26' },
      { site_id: siteId, person_id: personId, skill_code: 'civil', mode: 'hours', hours: 80, start_date: '2027-02-01', end_date: '2027-02-12', go_live_date: '2027-02-12' },
    ];
    const off = await reader.api.call('post', '/pmo/allocations/reallocation-preview', { region_id: REGION, candidates });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ enabled: false, applied: false, recommendations: [] });
    const cur = await admin.api.call('get', '/settings/pmo-allocation');
    const on = await admin.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, reallocation_enabled: true, reason: REASON }, { 'If-Match': String(cur.headers.etag) });
    expect(on.status).toBe(200);
    expect(on.body.reallocation_enabled).toBe(true);
    const before = (await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM pmo_allocations WHERE region_id = ${REGION}`))[0]?.n;
    const preview = await reader.api.call('post', '/pmo/allocations/reallocation-preview', { region_id: REGION, candidates });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ enabled: true, applied: false, decision: 'authorized_human' });
    // The nearer go-live ranks first even though it was second in the input.
    expect(preview.body.recommendations[0]).toMatchObject({ rank: 1, go_live_date: '2027-02-12', slack_days: 0 });
    expect(preview.body.recommendations[1].go_live_date).toBe('2027-03-26');
    expect(preview.body.metrics.baseline.candidates).toBe(2);
    expect(preview.body.metrics.recommended.go_live_hits).toBe(2);
    const after = (await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM pmo_allocations WHERE region_id = ${REGION}`))[0]?.n;
    expect(after).toBe(before);
    const back = await admin.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, reason: REASON }, { 'If-Match': String(on.headers.etag) });
    expect(back.status).toBe(200);
    expect(back.body.reallocation_enabled).toBe(false);
  });

  it('guards the settings door', async () => {
    const cur = await admin.api.call('get', '/settings/pmo-allocation');
    const tag = String(cur.headers.etag);
    expect((await requester.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, reason: REASON }, { 'If-Match': tag })).status).toBe(403);
    expect((await admin.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, pmo_type: 'chaotic', reason: REASON }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, reason: REASON })).status).toBe(428);
    expect((await admin.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, reason: REASON }, { 'If-Match': tag })).status).toBe(409);
  });

  it('notifies the requester on a decision when the setting is on, and exports the list as CSV', async () => {
    const cur = await admin.api.call('get', '/settings/pmo-allocation');
    const on = await admin.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, notify_decisions: true, reason: REASON }, { 'If-Match': String(cur.headers.etag) });
    expect(on.status).toBe(200);
    expect(on.body.notify_decisions).toBe(true);
    const d = await req(requester, base({ hours: 10, start_date: D(21), end_date: D(25) }));
    expect(d.status).toBe(201);
    expect((await admin.api.call('post', `/pmo/allocations/${d.body.id}/commit`, { version: 1, reason: REASON })).status).toBe(200);
    const notes = await q<{ kind: string; title: string; link: string }>(db,
      `SELECT kind, title, link FROM notifications WHERE user_id = $1 AND kind = 'pmo_allocation'`, [requester.user.id]);
    expect(notes).toEqual([{ kind: 'pmo_allocation', title: 'Allocation committed', link: '/pmo/allocation' }]);
    const csv = await reader.api.call('get', `/pmo/allocations/export?region_id=${REGION}`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('id,site_code,region_id,person_name,skill_code');
    expect(csv.text).toContain(',civil,hours,');
    expect((await outsider.api.call('get', `/pmo/allocations/export?region_id=${REGION}`)).status).toBe(403);
    const back = await admin.api.call('put', '/settings/pmo-allocation', { ...SETTINGS, reason: REASON }, { 'If-Match': String(on.headers.etag) });
    expect(back.status).toBe(200);
  });
  it('qualification guard: block/warn, level/certificate/evidence/expiry, waiver, gaps, commit and reassign (PMI-07)', async () => {
    const put = async (over: Record<string, unknown>) => {
      const cur = await admin.api.call('get', '/settings/pmo-allocation');
      const r = await admin.api.call('put', '/settings/pmo-allocation',
        { ...SETTINGS, reason: REASON, ...over }, { 'If-Match': String(cur.headers.etag) });
      expect(r.status).toBe(200);
      return r;
    };
    const requirement = [{ skill_code: 'civil', min_level: 'Advanced', mandatory_certificate: true,
      certificate_code: 'civil_cert', require_evidence: true, require_expiry: true }];
    await db.query(`INSERT INTO register_definitions (register_key, name_en, module_key, enabled)
      VALUES ('staff_competencies', 'Staff competencies', 'sites', true) ON CONFLICT (register_key) DO NOTHING`);
    const seed = async (holder: string, data: Record<string, unknown>) => {
      const rows = await q<{ id: string }>(db,
        `INSERT INTO register_records (entity_id, is_current, register_key, state, is_global, data)
         VALUES (gen_random_uuid(), true, 'staff_competencies', 'approved', true, $1::jsonb) RETURNING id`,
        [JSON.stringify({ competency: 'civil', holder_user: holder, ...data })]);
      return rows[0]!.id;
    };
    const qualifiedRow = await seed(personId, { competency_level: 'Advanced', assessed_date: '2026-01-01',
      expiry_date: '2028-06-30', certificate_no: 'civil_cert' });
    const noProofRow = await seed(reader.user.id, { competency_level: 'Advanced', assessed_date: '2026-01-01',
      expiry_date: '2028-06-30' });
    const expiredRow = await seed(requester.user.id, { competency_level: 'Practitioner', assessed_date: '2024-01-01',
      expiry_date: '2026-01-01' });
    try {
      const blocked = await put({ qualification_mode: 'block', critical_skill_requirements: requirement,
        qualification_waiver_enabled: true, qualification_waiver_max_days: 366, qualification_notify_enabled: true });
      expect(blocked.body).toMatchObject({ qualification_mode: 'block', qualification_guard_enabled: true,
        critical_skill_codes: ['civil'] });
      const skills = await reader.api.call('get',
        `/pmo/allocations/skills/${requester.user.id}/civil?start_date=2027-02-01&end_date=2027-02-05`);
      expect(skills.status).toBe(200);
      expect(skills.body.eligibility).toMatchObject({ critical: true, blocked: true, status: 'below_min_level' });
      expect((skills.body.alternatives as { person_id: string }[]).map((a) => a.person_id)).toContain(personId);
      const refused = await req(requester, base({ person_id: requester.user.id, hours: 10,
        start_date: '2027-02-01', end_date: '2027-02-05' }));
      expect(refused.status).toBe(422);
      expect(JSON.stringify(refused.body)).toContain('qualification_below_min_level');
      // level and expiry are not proof: no certificate_no refuses, named
      const noProof = await req(requester, base({ person_id: reader.user.id, hours: 10,
        start_date: '2027-02-01', end_date: '2027-02-05' }));
      expect(noProof.status).toBe(422);
      expect(JSON.stringify(noProof.body)).toContain('qualification_certificate_missing');
      // warn mode assigns with the warning named and notifies the person once
      await put({ qualification_mode: 'warn', critical_skill_requirements: requirement,
        qualification_waiver_enabled: true, qualification_notify_enabled: true });
      const warned = await req(admin, base({ person_id: requester.user.id, hours: 10,
        start_date: '2027-02-01', end_date: '2027-02-05' }));
      expect(warned.status).toBe(201);
      expect(warned.body).toMatchObject({ qualification_warning: true });
      expect(warned.body.qualification).toMatchObject({ status: 'below_min_level', warning: true });
      const notes = await q<{ title: string }>(db,
        `SELECT title FROM notifications WHERE user_id = $1 AND kind = 'pmo_allocation' AND title LIKE 'Qualification warning%'`,
        [requester.user.id]);
      expect(notes.length).toBe(1);
      // commit re-checks: switching back to block refuses the warned request
      await put({ qualification_mode: 'block', critical_skill_requirements: requirement,
        qualification_waiver_enabled: true, qualification_notify_enabled: true });
      const approver = await plainAdmin(app, db);
      const commitRefused = await approver.api.call('post', `/pmo/allocations/${warned.body.id}/commit`,
        { version: 1, reason: REASON });
      expect(commitRefused.status).toBe(422);
      expect(JSON.stringify(commitRefused.body)).toContain('qualification_');
      // an approved waiver (admin, not the holder, time-boxed) assigns with a warning
      const waiver = await admin.api.call('post', '/pmo/allocations/qualification-waivers', {
        person_id: requester.user.id, skill_code: 'civil', authority: 'steering_board',
        valid_from: '2027-01-01', valid_until: '2027-03-31', reason: 'Renewal booked, sponsor approved' });
      expect(waiver.status).toBe(201);
      expect(waiver.body).toMatchObject({ skill_code: 'civil', authority: 'steering_board' });
      const nonCriticalWaiver = await admin.api.call('post', '/pmo/allocations/qualification-waivers', {
        person_id: requester.user.id, skill_code: 'survey', authority: 'steering_board',
        valid_from: '2027-01-01', valid_until: '2027-03-31', reason: 'Not a critical skill' });
      expect(nonCriticalWaiver.status).toBe(422);
      const selfWaiver = await admin.api.call('post', '/pmo/allocations/qualification-waivers', {
        person_id: personId, skill_code: 'civil', authority: 'steering_board',
        valid_from: '2027-01-01', valid_until: '2027-03-31', reason: 'Self approval attempt' });
      expect(selfWaiver.status).toBe(403);
      const waived = await req(requester, base({ person_id: requester.user.id, hours: 10,
        start_date: '2027-02-08', end_date: '2027-02-12' }));
      expect(waived.status).toBe(201);
      expect(waived.body.qualification).toMatchObject({ status: 'exempt', warning: true });
      // live gap report from the register: qualified eligible, holder waived
      const gaps = await reader.api.call('get', '/pmo/allocations/qualification-gaps?end_date=2027-02-12');
      expect(gaps.status).toBe(200);
      const byPerson = Object.fromEntries((gaps.body.rows as { person_id: string; status: string }[])
        .map((r) => [r.person_id, r.status]));
      expect(byPerson[personId]).toBe('eligible');
      expect(byPerson[requester.user.id]).toBe('exempt');
      expect(byPerson[reader.user.id]).toBe('certificate_missing');
      expect(gaps.body.report.waived).toBeGreaterThanOrEqual(1);
      // reassign to an ineligible person is refused by the same guard
      const okAlloc = await req(requester, base({ person_id: personId, hours: 10,
        start_date: '2027-03-01', end_date: '2027-03-05' }));
      expect(okAlloc.status).toBe(201);
      const reassign = await admin.api.call('post', `/pmo/allocations/${okAlloc.body.id}/resolve`, {
        version: 1, action: 'reassign', person_id: reader.user.id, reason: REASON });
      expect(reassign.status).toBe(422);
      expect(JSON.stringify(reassign.body)).toContain('qualification_certificate_missing');
      // revoking the waiver restores the block
      const revoked = await admin.api.call('post',
        `/pmo/allocations/qualification-waivers/${waiver.body.id}/revoke`,
        { reason: 'Renewal evidence received' });
      expect(revoked.status).toBe(200);
      expect(revoked.body.id).toBe(waiver.body.id);
      const refusedAgain = await req(requester, base({ person_id: requester.user.id, hours: 10,
        start_date: '2027-02-15', end_date: '2027-02-19' }));
      expect(refusedAgain.status).toBe(422);
    } finally {
      const cleared = await put({ qualification_mode: 'off', critical_skill_codes: [], critical_skill_requirements: [],
        qualification_waiver_enabled: true, qualification_notify_enabled: false });
      // clearing the requirements clears the derived maps too (no resurrection)
      expect(cleared.body).toMatchObject({ critical_skill_codes: [], critical_skill_requirements: [],
        qualification_min_levels: {}, qualification_proof_required_skills: [], qualification_certificate_codes: {} });
      await db.query(`DELETE FROM pmo_qualification_exemptions WHERE skill_code = 'civil'`);
      await db.query(`DELETE FROM register_records WHERE id = ANY($1::uuid[])`, [[qualifiedRow, expiredRow, noProofRow]]);
    }
  });

});
