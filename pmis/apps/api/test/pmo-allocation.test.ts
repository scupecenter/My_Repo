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
  await db.query(`DELETE FROM pmo_allocations WHERE site_id = $1`, [siteId]);
  await db.query(`DELETE FROM notifications WHERE kind = 'pmo_allocation'`);
  await db.query(`DELETE FROM sites WHERE id = $1`, [siteId]);
  await db.end();
  await app.close();
});

const req = (who: Actor, body: unknown) => who.api.call('post', '/pmo/allocations', body);
const base = (over: Record<string, unknown> = {}) => ({
  site_id: siteId, person_id: personId, skill_code: 'civil', mode: 'hours', hours: 80,
  start_date: '2026-12-14', end_date: '2026-12-25', ...over,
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
    expect((await req(requester, base({ end_date: '2026-12-13' }))).status).toBe(422);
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
    const b = await req(requester, base({ hours: 100, start_date: '2026-12-14', end_date: '2026-12-18' }));
    expect(b.status).toBe(201);
    expect((b.body.would_conflict as unknown[]).length).toBe(1);
    const bId = b.body.id as string;
    const blocked = await admin.api.call('post', `/pmo/allocations/${bId}/commit`, { version: 1, reason: REASON });
    expect(blocked.status).toBe(422);
    expect(JSON.stringify(blocked.body)).toContain('conflict_over_allocated');
    // stale version is refused
    expect((await admin.api.call('post', `/pmo/allocations/${bId}/resolve`, { version: 99, action: 'move', start_date: '2026-12-28', end_date: '2027-01-01', reason: REASON })).status).toBe(412);
    // move alone still leaves the week over capacity; reduce then brings it under
    const moved = await admin.api.call('post', `/pmo/allocations/${bId}/resolve`, { version: 1, action: 'move', start_date: '2026-12-28', end_date: '2027-01-01', reason: REASON });
    expect(moved.status).toBe(200);
    const reduced = await admin.api.call('post', `/pmo/allocations/${bId}/resolve`, { version: 2, action: 'reduce', hours: 30, reason: REASON });
    expect(reduced.status).toBe(200);
    expect(reduced.body).toMatchObject({ start_date: '2026-12-28', hours: 30 });
    expect((await admin.api.call('post', `/pmo/allocations/${bId}/commit`, { version: 3, reason: REASON })).status).toBe(200);
    const released = await admin.api.call('post', `/pmo/allocations/${aId}/release`, { version: 2, reason: REASON });
    expect(released.status).toBe(200);
    expect(released.body).toMatchObject({ status: 'released' });
    const list = await reader.api.call('get', `/pmo/allocations?region_id=${REGION}`);
    expect(list.status).toBe(200);
    expect((list.body.items as { status: string }[]).map((x) => x.status).sort()).toEqual(['committed', 'released']);
  });

  it('cancels a request, detects conflicts when capacity shrinks, and checks skills', async () => {
    const c = await req(requester, base({ hours: 10, start_date: '2026-12-14', end_date: '2026-12-18' }));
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
    const before = (await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM pmo_allocations WHERE region_id = ${REGION}`))[0]?.n;
    const sim = await reader.api.call('post', '/pmo/allocations/simulate', {
      region_id: REGION,
      proposals: [{ site_id: siteId, person_id: personId, skill_code: 'civil', mode: 'hours', hours: 100, start_date: '2026-12-14', end_date: '2026-12-18' }],
    });
    expect(sim.status).toBe(200);
    expect(sim.body.totals.over).toBeGreaterThan(0);
    const after = (await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM pmo_allocations WHERE region_id = ${REGION}`))[0]?.n;
    expect(after).toBe(before);
    const saved = await admin.api.call('post', '/pmo/allocation-simulations', {
      name: 'December cover', region_id: REGION,
      proposals: [{ site_id: siteId, person_id: personId, skill_code: 'civil', mode: 'hours', hours: 100, start_date: '2026-12-14', end_date: '2026-12-18' }],
    });
    expect(saved.status).toBe(201);
    const simId = saved.body.id as string;
    const list = await reader.api.call('get', '/pmo/allocation-simulations');
    expect((list.body.items as { id: string }[]).some((x) => x.id === simId)).toBe(true);
    expect((await admin.api.call('put', `/pmo/allocation-simulations/${simId}`, { name: 'December cover', region_id: REGION, version: 99, proposals: [{ site_id: siteId, person_id: personId, skill_code: 'civil', mode: 'hours', hours: 100, start_date: '2026-12-14', end_date: '2026-12-18' }] })).status).toBe(412);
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
    const d = await req(requester, base({ hours: 10, start_date: '2027-01-04', end_date: '2027-01-08' }));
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
});
