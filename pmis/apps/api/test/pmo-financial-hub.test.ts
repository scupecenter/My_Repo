import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Central Financial Hub (PMO), database contract 12323_pmo_financial_hub.sql, literally:
 *   pmo_hub_allocation_create(funding_source_id, project_id, currency, allocated_amount, reason)
 *   pmo_hub_allocation_update(id, allocated_amount, status, reason)   -- null keeps current (API)
 *   pmo_hub_disburse(allocation, amount, currency, advance_ref, invoice_ref, reason)
 *   pmo_hub_report_json()  -> { is_advisor, can_disburse, can_edit,
 *                               projects[{project_id,currency,allocated,given,remaining,allocations,disbursements}],
 *                               totals[], sources[], allocations[] }
 *   pmo_hub_advisor_json() -> { role, is_advisor, can_assign,
 *                               advisors[{assignment_id,user_id,valid_from,valid_to,active}] }
 *   pmo_hub_advisor_assign(user_id, all_regions, region_ids, all_modules, module_keys, reason, project_ids)
 * Routes: GET /pmo-finance/hub/report, POST /pmo-finance/hub/allocations,
 * PATCH /pmo-finance/hub/allocations/:id, POST /pmo-finance/hub/allocations/:id/disburse,
 * GET|PUT /pmo-finance/hub/advisor. Every write is zod-strict with a mandatory reason.
 * Allocations are set by the Financial Advisor or an admin; only an active
 * FIN_ADVISOR assignment gives money out, admins included in the refusal — so no
 * admin gate sits in the API and the doors decide. Giving never passes the allocation
 * cap or the funding source balance (received minus already given, source currency);
 * an allocation's currency is its funding source's currency, and one active allocation
 * caps each (funding source, project, currency). project_id names a real project:
an unknown project is refused, and the advisor must be scoped to that project's
region to disburse for it. The FIN_ADVISOR position itself is seeded by
migration 1221 in #1257 (not merged before this carrier, not copied here):
until it lands the hub doors fail closed and nobody is the advisor, so this
suite runs with #1257 merged ahead of the carrier. Read/write scope is fail closed:
only an enforced assignment (project_scope_enforced, set by the hub assign door,
never by the generic idm_assign door alone) authorizes its projects — region
scope intersected with the explicitly named project_ids — in the centre report,
the advisor read, allocation create/update and disbursement; a plain signed-in
user reads flags with empty rows, and global source totals are admin-only —
in the neighbouring funding list (GET /pmo-finance/funding) too: an advisor
reads only the sources allocated to authorized projects, with the global
committed/disbursed/remaining figures null, and a plain user an empty list.
 */
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;
let admin: Actor;
let advisor: Actor;
let advisorId: string;
let plain: Actor;
let currency: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  admin = await plainAdmin(app, db);
  // The advisor is deliberately NOT an admin: allocating and disbursing must work anyway.
  advisor = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  advisorId = advisor.user.id;
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  currency = (await admin.api.call('get', '/settings/pmo-finance')).body.base_currency as string;
});
// A failed assertion must never leak its transaction into the next test.
afterEach(async () => {
  await db.query('ROLLBACK').catch(() => undefined);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const fails = async (run: () => Promise<unknown>, re: RegExp) => {
  await db.query('SAVEPOINT s');
  await expect(run()).rejects.toThrow(re);
  await db.query('ROLLBACK TO s');
};

/** A funding source with real money received against it, through the existing funding doors. */
const seedSource = async (received: number): Promise<string> => {
  const name = `HUB seed ${randomUUID().slice(0, 8)}`;
  const created = await admin.api.call('post', '/pmo-finance/funding',
    { reason: 'Seed a funding source for the test', name, currency, committed_amount: received });
  expect(created.status).toBe(200);
  const got = await admin.api.call('post', `/pmo-finance/funding/${created.body.id}/disbursements`,
    { reason: 'Receive the seed money', amount: received, currency, received_date: '2026-11-20' });
  expect(got.status).toBe(200);
  return created.body.id as string;
};

const report = async (who: Actor = admin) => {
  const r = await who.api.call('get', '/pmo-finance/hub/report');
  expect(r.status).toBe(200);
  return r.body as {
    is_advisor: boolean; can_disburse: boolean; can_edit: boolean;
    projects: { project_id: string; currency: string; allocated: number; given: number; remaining: number; allocations: number; disbursements: number }[];
    totals: { currency: string; allocated: number; given: number; remaining: number; projects: number; allocations: number; disbursements: number }[];
    sources: { id: string; name: string; currency: string; status: string; committed_amount: number | null; received: number | null; allocated: number; given: number; balance: number | null; rates_missing: boolean }[];
    allocations: { id: string; funding_source_id: string; funding_source_name: string; project_id: string; currency: string; allocated_amount: number; given: number; remaining: number; disbursements: number; status: string }[];
  };
};

/** Assign the advisor position once (all regions, all modules, named explicitly); re-assigning an active holder is refused by the door, so later tests reuse it. */
const assignAdvisor = async () => {
  const seen = await admin.api.call('get', '/pmo-finance/hub/advisor');
  expect(seen.status).toBe(200);
  if ((seen.body.advisors as { user_id: string; active: boolean }[]).some((a) => a.user_id === advisorId && a.active)) return seen.body;
  const r = await admin.api.call('put', '/pmo-finance/hub/advisor', {
    reason: 'Assign the Financial Advisor for the test', user_id: advisorId,
    all_regions: true, region_ids: [], all_modules: true, module_keys: [],
  });
  expect(r.status).toBe(200);
  return r.body;
};

/** A real project row in one region; allocations name it, never an invented uuid. */
const makeProject = async (regionId = 4): Promise<string> => {
  const code = `HUB${randomUUID().slice(0, 8)}`;
  const r = await db.query(`INSERT INTO projects (code, name_en, region_id) VALUES ($1, $2, $3) RETURNING id`, [code, code, regionId]);
  return r.rows[0].id as string;
};

const allocate = (who: Actor, sourceId: string, projectId: string, allocatedAmount: number, cur: string = currency) =>
  who.api.call('post', '/pmo-finance/hub/allocations',
    { reason: 'Allocate against the funding source', funding_source_id: sourceId, project_id: projectId, currency: cur, allocated_amount: allocatedAmount });

describe('pmo financial hub', () => {
  it('advisor disburses without being admin; everyone else is refused, admin included', async () => {
    const sourceId = await seedSource(10_000);
    const projectId = await makeProject();
    const created = await allocate(admin, sourceId, projectId, 2_000);
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      funding_source_id: sourceId, project_id: projectId, currency,
      allocated_amount: 2000, given: 0, remaining: 2000, disbursements: 0, status: 'active',
    });
    const allocationId = created.body.id as string;
    const advanceRef = randomUUID();
    const invoiceRef = randomUUID();
    const disburse = (who: Actor, amount: number, extra: Record<string, unknown> = {}) =>
      who.api.call('post', `/pmo-finance/hub/allocations/${allocationId}/disburse`,
        { reason: 'Give expense money to the project', amount, currency, advance_ref: null, invoice_ref: null, ...extra });

    // Assigning is an admin act with a mandatory reason and an explicitly named scope;
    // a plain user cannot assign, nobody assigns without a reason, with smuggled keys,
    // or with an unnamed scope (all_regions false and no region named).
    expect((await plain.api.call('put', '/pmo-finance/hub/advisor',
      { reason: 'Assign myself', user_id: advisorId, all_regions: true, region_ids: [], all_modules: true, module_keys: [] })).status).toBe(403);
    expect([400, 422]).toContain((await admin.api.call('put', '/pmo-finance/hub/advisor',
      { user_id: advisorId, all_regions: true, region_ids: [], all_modules: true, module_keys: [] })).status);
    expect([400, 422]).toContain((await admin.api.call('put', '/pmo-finance/hub/advisor',
      { reason: 'Assign with a smuggled key', user_id: advisorId, all_regions: true, region_ids: [], all_modules: true, module_keys: [], is_admin: true })).status);
    expect([400, 422]).toContain((await admin.api.call('put', '/pmo-finance/hub/advisor',
      { reason: 'Assign with no scope named', user_id: advisorId, all_regions: false, region_ids: [], all_modules: false, module_keys: [] })).status);
    // Allocation writes are advisor-or-admin at the door: a plain user is refused.
    expect((await allocate(plain, sourceId, await makeProject(), 1)).status).toBe(403);

    await assignAdvisor();
    const advisorJson = (await admin.api.call('get', '/pmo-finance/hub/advisor')).body;
    expect(advisorJson).toMatchObject({ is_advisor: false, can_assign: true });
    expect(advisorJson.role).toMatchObject({ code: 'FIN_ADVISOR', is_active: true });
    expect(advisorJson.advisors).toContainEqual(expect.objectContaining({ user_id: advisorId, active: true, valid_to: null }));
    // Assigning an active holder again is refused, never stacked.
    expect([400, 422, 409]).toContain((await admin.api.call('put', '/pmo-finance/hub/advisor',
      { reason: 'Assign the same advisor again', user_id: advisorId, all_regions: true, region_ids: [], all_modules: true, module_keys: [] })).status);

    const seenByAdvisor = await advisor.api.call('get', '/pmo-finance/hub/advisor');
    expect(seenByAdvisor.status).toBe(200);
    expect(seenByAdvisor.body).toMatchObject({ is_advisor: true, can_assign: false });
    expect(await report(advisor)).toMatchObject({ is_advisor: true, can_disburse: true, can_edit: true });
    expect(await report(admin)).toMatchObject({ is_advisor: false, can_disburse: false, can_edit: true });
    expect(await report(plain)).toMatchObject({ is_advisor: false, can_disburse: false, can_edit: false });
    // A plain signed-in user (can_edit false) reads no centre row at all:
    // no project, total, source or allocation leaks through the report.
    const plainReport = await report(plain);
    expect(plainReport.projects).toEqual([]);
    expect(plainReport.totals).toEqual([]);
    expect(plainReport.sources).toEqual([]);
    expect(plainReport.allocations).toEqual([]);
    const plainAdvisor = await plain.api.call('get', '/pmo-finance/hub/advisor');
    expect(plainAdvisor.status).toBe(200);
    expect(plainAdvisor.body.advisors).toEqual([]);
    // The advisor reads only their own assignment row, not every holder.
    expect(seenByAdvisor.body.advisors.every((a: { user_id: string }) => a.user_id === advisorId)).toBe(true);

    // The advisor, not an admin, also sets allocations, and disburses with both refs.
    const byAdvisor = await allocate(advisor, sourceId, await makeProject(), 500);
    expect(byAdvisor.status).toBe(200);
    const paid = await disburse(advisor, 700, { advance_ref: advanceRef, invoice_ref: invoiceRef });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({
      allocation_id: allocationId, funding_source_id: sourceId, project_id: projectId,
      amount: 700, currency, advance_ref: advanceRef, invoice_ref: invoiceRef, given_by: advisorId,
      // Global source totals cover other projects: never in the advisor's answer.
      source_received: null, source_given: null, source_balance: null,
    });
    expect(paid.body.allocation).toMatchObject({ id: allocationId, given: 700, remaining: 1300, disbursements: 1 });

    // A plain user does not disburse, and neither does an admin who is not the advisor.
    expect((await disburse(plain, 100)).status).toBe(403);
    expect((await disburse(admin, 100)).status).toBe(403);

    // Reason is mandatory and unknown keys are refused, advisor included.
    expect([400, 422]).toContain((await advisor.api.call('post',
      `/pmo-finance/hub/allocations/${allocationId}/disburse`, { amount: 1, currency })).status);
    expect([400, 422]).toContain((await disburse(advisor, 1, { project_limit: 999_999 })).status);

    // The door itself, not only the API, refuses a non-advisor and pays the advisor.
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await fails(
      () => db.query(`SELECT pmo_hub_disburse($1::uuid, 50, $2, NULL, NULL, 'admin is not the advisor')`,
        [allocationId, currency]),
      /advisor/i,
    );
    await beginAs(db, advisorId);
    const direct = (await db.query(
      `SELECT pmo_hub_disburse($1::uuid, 300, $2, NULL, NULL, 'advisor at the door') AS j`,
      [allocationId, currency])).rows[0].j as { amount: number; allocation: { given: number; remaining: number }; source_balance: number | null };
    expect(direct).toMatchObject({ amount: 300, source_balance: null });
    expect(direct.allocation).toMatchObject({ given: 1000, remaining: 1000 });
    await db.query('ROLLBACK');
  });

  it('one active allocation per source, project and currency; currency is the source currency; null update keeps current', async () => {
    await assignAdvisor();
    const sourceId = await seedSource(10_000);
    const projectId = await makeProject();

    // A currency other than the funding source's is refused.
    const other = currency === 'USD' ? 'EUR' : 'USD';
    const mismatch = await allocate(admin, sourceId, projectId, 500, other);
    expect([400, 422]).toContain(mismatch.status);
    expect(JSON.stringify(mismatch.body)).toMatch(/currency/i);

    const created = await allocate(admin, sourceId, projectId, 500);
    expect(created.status).toBe(200);
    // A second active cap for the same source, project and currency is refused, not stacked.
    const duplicate = await allocate(admin, sourceId, projectId, 1);
    expect([400, 422]).toContain(duplicate.status);
    expect(JSON.stringify(duplicate.body)).toMatch(/duplicate|one active/i);

    const id = created.body.id as string;
    const patch = (who: Actor, body: Record<string, unknown>) =>
      who.api.call('patch', `/pmo-finance/hub/allocations/${id}`, { reason: 'Update the allocation', ...body });

    // Null status keeps the status while the cap changes; null cap keeps the cap while it closes.
    const raised = await patch(advisor, { allocated_amount: 800, status: null });
    expect(raised.status).toBe(200);
    expect(raised.body).toMatchObject({ allocated_amount: 800, status: 'active' });
    const closed = await patch(admin, { allocated_amount: null, status: 'closed' });
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ allocated_amount: 800, status: 'closed' });
    // A closed allocation gives no more money, even to the advisor.
    const giveClosed = await advisor.api.call('post', `/pmo-finance/hub/allocations/${id}/disburse`,
      { reason: 'Give from a closed allocation', amount: 1, currency, advance_ref: null, invoice_ref: null });
    expect([400, 422]).toContain(giveClosed.status);
    // Reopening with both fields named works; an empty patch and a plain user do not.
    const reopened = await patch(admin, { allocated_amount: 800, status: 'active' });
    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({ allocated_amount: 800, status: 'active' });
    expect([400, 422]).toContain((await patch(admin, {})).status);
    expect((await patch(plain, { allocated_amount: 1 })).status).toBe(403);
  });

  it('giving never passes the allocation cap or the funding source balance', async () => {
    await assignAdvisor();
    const sourceId = await seedSource(1_000);
    const projectId = await makeProject();
    // The cap may exceed what the source has received; giving is where both limits bite.
    const created = await allocate(admin, sourceId, projectId, 2_000);
    expect(created.status).toBe(200);
    const id = created.body.id as string;
    const give = (amount: number) => advisor.api.call('post', `/pmo-finance/hub/allocations/${id}/disburse`,
      { reason: 'Give expense money', amount, currency, advance_ref: null, invoice_ref: null });

    // Past the source balance (1000 received) though inside the cap: refused.
    const overSource = await give(1_001);
    expect([400, 422]).toContain(overSource.status);
    expect(JSON.stringify(overSource.body)).toMatch(/balance|exceed/i);

    const paid = await give(400);
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ source_received: null, source_given: null, source_balance: null });
    expect(paid.body.allocation).toMatchObject({ given: 400, remaining: 1600 });
    // 600 of source balance remains: 601 is refused, 600 exactly is given.
    expect([400, 422]).toContain((await give(601)).status);
    expect((await give(600)).status).toBe(200);
    expect([400, 422]).toContain((await give(1)).status);
    // The cap cannot shrink below what was already given (1000).
    expect([400, 422]).toContain((await admin.api.call('patch', `/pmo-finance/hub/allocations/${id}`,
      { reason: 'Shrink below given', allocated_amount: 999, status: null })).status);

    // Past the allocation cap itself, on a source with plenty received: refused.
    const richSource = await seedSource(10_000);
    const small = await allocate(admin, richSource, await makeProject(), 300);
    expect(small.status).toBe(200);
    const overCap = await advisor.api.call('post', `/pmo-finance/hub/allocations/${small.body.id}/disburse`,
      { reason: 'Give past the cap', amount: 301, currency, advance_ref: null, invoice_ref: null });
    expect([400, 422]).toContain(overCap.status);
    expect(JSON.stringify(overCap.body)).toMatch(/allocation|exceed/i);
  });

  it('the report carries exact per-project, per-currency and per-source rows', async () => {
    await assignAdvisor();
    const before = await report();
    const beforeTotal = before.totals.find((t) => t.currency === currency);
    const sourceId = await seedSource(20_000);
    const otherSource = await seedSource(5_000);
    const a = await makeProject();
    const b = await makeProject();
    const allocA = await allocate(admin, sourceId, a, 2_500);
    const allocA2 = await allocate(admin, otherSource, a, 500);
    const allocB = await allocate(admin, sourceId, b, 1_200);
    expect([allocA.status, allocA2.status, allocB.status]).toEqual([200, 200, 200]);

    const paid = await advisor.api.call('post', `/pmo-finance/hub/allocations/${allocA.body.id}/disburse`,
      { reason: 'Give part of project A', amount: 900, currency, advance_ref: null, invoice_ref: null });
    expect(paid.status).toBe(200);

    const after = await report();
    expect(after.projects.find((p) => p.project_id === a && p.currency === currency)).toMatchObject({
      allocated: 3000, given: 900, remaining: 2100, allocations: 2, disbursements: 1,
    });
    expect(after.projects.find((p) => p.project_id === b && p.currency === currency)).toMatchObject({
      allocated: 1200, given: 0, remaining: 1200, allocations: 1, disbursements: 0,
    });
    // Per-currency totals move by exactly this test's money (4200 allocated, 900 given).
    const afterTotal = after.totals.find((t) => t.currency === currency)!;
    expect(afterTotal.allocated - (beforeTotal?.allocated ?? 0)).toBe(4200);
    expect(afterTotal.given - (beforeTotal?.given ?? 0)).toBe(900);
    expect(afterTotal.remaining).toBe(afterTotal.allocated - afterTotal.given);
    // Per-source rows are exact for the two fresh sources.
    expect(after.sources.find((s) => s.id === sourceId)).toMatchObject({
      currency, status: 'active', committed_amount: 20000, received: 20000,
      allocated: 3700, given: 900, balance: 19100, rates_missing: false,
    });
    expect(after.sources.find((s) => s.id === otherSource)).toMatchObject({
      currency, received: 5000, allocated: 500, given: 0, balance: 5000, rates_missing: false,
    });
    const listed = after.allocations.filter((x) => x.project_id === a);
    expect(listed).toHaveLength(2);
    expect(listed.reduce((sum, x) => sum + Number(x.allocated_amount), 0)).toBe(3000);
    expect(listed.reduce((sum, x) => sum + Number(x.given), 0)).toBe(900);
    expect(listed.every((x) => typeof x.funding_source_name === 'string' && x.funding_source_name.length > 0)).toBe(true);
  });

  it('two projects: a region-scoped advisor disburses for his project only; unknown project refused', async () => {
    await assignAdvisor();
    const sourceId = await seedSource(10_000);
    // An allocation naming no real project is refused.
    expect([400, 422]).toContain((await allocate(admin, sourceId, randomUUID(), 100)).status);
    const scoped = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });
    const scopedId = scoped.user.id;
    const assigned = await admin.api.call('put', '/pmo-finance/hub/advisor', {
      reason: 'Assign a region-scoped Financial Advisor', user_id: scopedId,
      all_regions: false, region_ids: [1], all_modules: false, module_keys: ['financial_advances'],
    });
    expect(assigned.status).toBe(200);
    const projA = await makeProject(1);
    const projB = await makeProject(2);
    const allocA = await allocate(admin, sourceId, projA, 1_000);
    const allocB = await allocate(admin, sourceId, projB, 1_000);
    expect([allocA.status, allocB.status]).toEqual([200, 200]);
    const give = (who: Actor, id: string) => who.api.call('post', `/pmo-finance/hub/allocations/${id}/disburse`,
      { reason: 'Give custody money to the project', amount: 100, currency, advance_ref: null, invoice_ref: null });
    expect((await give(scoped, allocA.body.id)).status).toBe(200);
    const refused = await give(scoped, allocB.body.id);
    expect([400, 403, 422]).toContain(refused.status);
    expect(JSON.stringify(refused.body)).toMatch(/Financial Advisor for this project/i);
    // The region-scoped advisor's report carries his project only, and the
    // allocation cap doors refuse the other project the same way.
    const scopedReport = await report(scoped);
    expect(scopedReport.projects.map((x) => x.project_id)).toContain(projA);
    expect(scopedReport.projects.map((x) => x.project_id)).not.toContain(projB);
    expect(scopedReport.allocations.map((x) => x.project_id)).not.toContain(projB);
    expect((await allocate(scoped, sourceId, projB, 10)).status).toBe(403);
    expect((await scoped.api.call('patch', `/pmo-finance/hub/allocations/${allocB.body.id}`,
      { reason: 'Raise the other project cap', allocated_amount: 2_000, status: null })).status).toBe(403);
  });

  it('two projects: explicit project_ids authorize one project only, in report, cap create/update and giving', async () => {
    await assignAdvisor();
    const sourceId = await seedSource(10_000);
    const projA = await makeProject(1);
    const projB = await makeProject(2);
    const allocA = await allocate(admin, sourceId, projA, 1_000);
    const allocB = await allocate(admin, sourceId, projB, 2_000);
    expect([allocA.status, allocB.status]).toEqual([200, 200]);
    // Region scope covers both projects; the named project list narrows it to A.
    const named = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1, 2], modules: null });
    const namedId = named.user.id;
    const assigned = await admin.api.call('put', '/pmo-finance/hub/advisor', {
      reason: 'Assign an advisor for one named project', user_id: namedId,
      all_regions: false, region_ids: [1, 2], all_modules: false, module_keys: ['financial_advances'],
      project_ids: [projA],
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body).toMatchObject({ project_scope_enforced: true, project_ids: [projA] });
    // A named project outside the named region scope is refused at assign time.
    const outsider = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });
    expect([400, 422]).toContain((await admin.api.call('put', '/pmo-finance/hub/advisor', {
      reason: 'Assign with a project outside the region scope', user_id: outsider.user.id,
      all_regions: false, region_ids: [1], all_modules: false, module_keys: ['financial_advances'],
      project_ids: [projB],
    })).status);
    // Report: project A only; totals and source rows cover A only, and the
    // global committed/received/balance figures stay admin-only (null).
    const seen = await report(named);
    expect(seen).toMatchObject({ is_advisor: true, can_disburse: true, can_edit: true });
    expect(seen.projects.map((x) => x.project_id)).toEqual([projA]);
    expect(seen.allocations.map((x) => x.project_id)).toEqual([projA]);
    const total = seen.totals.find((t) => t.currency === currency)!;
    expect(total).toMatchObject({ allocated: 1_000, given: 0, projects: 1, allocations: 1 });
    const sourceRow = seen.sources.find((x) => x.id === sourceId)!;
    expect(sourceRow).toMatchObject({ committed_amount: null, received: null, balance: null, allocated: 1_000, given: 0 });
    // Cap create and update on project B are refused; on A they work.
    expect((await allocate(named, sourceId, projB, 10)).status).toBe(403);
    expect((await named.api.call('patch', `/pmo-finance/hub/allocations/${allocB.body.id}`,
      { reason: 'Raise the other project cap', allocated_amount: 3_000, status: null })).status).toBe(403);
    expect((await named.api.call('patch', `/pmo-finance/hub/allocations/${allocA.body.id}`,
      { reason: 'Raise my project cap', allocated_amount: 1_500, status: null })).status).toBe(200);
    // Giving: B refused, A paid, with no global source totals in the answer.
    const give = (id: string) => named.api.call('post', `/pmo-finance/hub/allocations/${id}/disburse`,
      { reason: 'Give custody money to the project', amount: 100, currency, advance_ref: null, invoice_ref: null });
    const refused = await give(allocB.body.id);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toMatch(/Financial Advisor for this project/i);
    const paid = await give(allocA.body.id);
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ source_received: null, source_given: null, source_balance: null });
  });

  it('an assignment through the generic idm_assign door alone grants no hub right until the hub door enforces it', async () => {
    await assignAdvisor();
    const sourceId = await seedSource(10_000);
    const projectId = await makeProject(4);
    const alloc = await allocate(admin, sourceId, projectId, 1_000);
    expect(alloc.status).toBe(200);
    const legacy = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
    const role = (await db.query(
      `SELECT id, team, default_profile_id FROM roles WHERE code = 'FIN_ADVISOR'`)).rows[0] as
      { id: string; team: string; default_profile_id: string };
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query(
      `SELECT idm_assign($1::uuid, $2::uuid, 'entry'::"PermissionLevel", $3::"TeamKind", now(), NULL,
         false, true, ARRAY[]::int[], true, ARRAY[]::text[], ARRAY[$4::uuid], 'generic door assignment')`,
      [legacy.user.id, role.id, role.team, role.default_profile_id]);
    await db.query('COMMIT');
    // All regions and all modules, yet unenforced: not the advisor here.
    expect(await report(legacy)).toMatchObject({ is_advisor: false, can_disburse: false, can_edit: false });
    expect((await report(legacy)).allocations).toEqual([]);
    expect((await legacy.api.call('post', `/pmo-finance/hub/allocations/${alloc.body.id}/disburse`,
      { reason: 'Give through an unenforced assignment', amount: 10, currency, advance_ref: null, invoice_ref: null })).status).toBe(403);
    expect((await allocate(legacy, sourceId, await makeProject(4), 10)).status).toBe(403);
    // The hub assign door takes the same assignment over and enforces it.
    const enforced = await admin.api.call('put', '/pmo-finance/hub/advisor', {
      reason: 'Enforce the advisor project scope', user_id: legacy.user.id,
      all_regions: true, region_ids: [], all_modules: true, module_keys: [], project_ids: [projectId],
    });
    expect(enforced.status).toBe(200);
    expect(enforced.body).toMatchObject({ project_scope_enforced: true, project_ids: [projectId] });
    expect(await report(legacy)).toMatchObject({ is_advisor: true, can_disburse: true, can_edit: true });
    expect((await legacy.api.call('post', `/pmo-finance/hub/allocations/${alloc.body.id}/disburse`,
      { reason: 'Give after enforcement', amount: 10, currency, advance_ref: null, invoice_ref: null })).status).toBe(200);
  });

  it('the neighbouring funding list exposes no global source totals outside the authorized scope', async () => {
    await assignAdvisor();
    const mine = await seedSource(10_000);
    const theirs = await seedSource(7_000);
    const projA = await makeProject(1);
    const projB = await makeProject(2);
    expect((await allocate(admin, mine, projA, 1_000)).status).toBe(200);
    expect((await allocate(admin, theirs, projB, 1_000)).status).toBe(200);
    const named = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1, 2], modules: null });
    const assigned = await admin.api.call('put', '/pmo-finance/hub/advisor', {
      reason: 'Assign an advisor for one named project', user_id: named.user.id,
      all_regions: false, region_ids: [1, 2], all_modules: false, module_keys: ['financial_advances'],
      project_ids: [projA],
    });
    expect(assigned.status).toBe(200);
    type FundingList = { can_edit: boolean; sources: { id: string; committed_amount: number | null; committed_base: number | null; disbursed: number | null; disbursed_base: number | null; remaining: number | null; remaining_base: number | null; disbursements: number | null }[] };
    const funding = async (who: Actor) => {
      const r = await who.api.call('get', '/pmo-finance/funding');
      expect(r.status).toBe(200);
      return r.body as FundingList;
    };
    // The advisor of project A sees that source only, every global total null;
    // the source allocated to project B alone is absent, not merely nulled.
    const seen = await funding(named);
    expect(seen.can_edit).toBe(false);
    expect(seen.sources.map((x) => x.id)).toContain(mine);
    expect(seen.sources.map((x) => x.id)).not.toContain(theirs);
    expect(seen.sources.find((x) => x.id === mine)).toMatchObject({
      committed_amount: null, committed_base: null, disbursed: null, disbursed_base: null,
      remaining: null, remaining_base: null, disbursements: null,
    });
    // A plain signed-in user reads no source and no total through this door.
    const plainSeen = await funding(plain);
    expect(plainSeen.can_edit).toBe(false);
    expect(plainSeen.sources).toEqual([]);
    // The admin still reads both sources with their real global totals.
    const adminSeen = await funding(admin);
    expect(adminSeen.can_edit).toBe(true);
    expect(adminSeen.sources.find((x) => x.id === mine)).toMatchObject({
      committed_amount: 10_000, disbursed: 10_000, remaining: 0, disbursements: 1,
    });
    expect(adminSeen.sources.find((x) => x.id === theirs)).toMatchObject({
      committed_amount: 7_000, disbursed: 7_000, remaining: 0, disbursements: 1,
    });
  });
});
