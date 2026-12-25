import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import type request from 'supertest';
import type { Api } from './helpers';
import { Actor, Site, actor, makeSite } from './wf-helpers';

/** Fixtures for the register framework (migration 0019), written straight into the database as the superuser. */

export const G = (module: string, ...actions: string[]): [string, string][] => actions.map((a) => [module, a]);

/** Replaces the region cell of a register row (key, level, region) and names its holders. */
export async function regCell(
  db: PgClient, key: string, region: number, kind: 'entry' | 'review' | 'approve',
  assignees: { user?: string[]; role?: string[]; group?: string[] }, rule: 'any_one' | 'all_members' = 'any_one',
): Promise<string> {
  const level = kind === 'entry' ? 1 : kind === 'review' ? 2 : 3;
  await db.query('DELETE FROM matrix_cells WHERE register_key = $1 AND level = $2 AND region_id = $3', [key, level, region]);
  const c = await db.query(
    'INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ($1, $2, $3::"MatrixRule", $4, false, now()) RETURNING id',
    [key, level, rule, region],
  );
  const id = c.rows[0].id as string;
  for (const [k, list] of [['user', assignees.user], ['role', assignees.role], ['group', assignees.group]] as const) {
    for (const ref of list ?? []) await db.query('INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, $2::"AssigneeKind", $3)', [id, k, ref]);
  }
  return id;
}

export interface Team {
  entry: Actor;
  review: Actor;
  approve: Actor;
  site: Site;
  region: number;
  key: string;
}

/** One entry, one review and one approve holder of the register row in a region, and a site there (Grid power and Optical fiber scope on). */
export async function team(app: NestExpressApplication, db: PgClient, key: string, module: string, region: number): Promise<Team> {
  const entry = await actor(app, db, { level: 'entry', grants: G(module, 'view', 'create', 'edit'), regions: [region], modules: null });
  const review = await actor(app, db, { level: 'review', grants: G(module, 'view'), regions: [region], modules: null });
  const approve = await actor(app, db, { level: 'approve', grants: G(module, 'view', 'approve'), regions: [region], modules: null });
  await regCell(db, key, region, 'entry', { user: [entry.user.id] });
  await regCell(db, key, region, 'review', { user: [review.user.id] });
  await regCell(db, key, region, 'approve', { user: [approve.user.id] });
  const site = await makeSite(db, region, { prefix: 'REG' });
  await db.query(`UPDATE sites SET scope_grid_power = 'yes', scope_optical_fiber = 'yes' WHERE id = $1`, [site.id]);
  return { entry, review, approve, site, region, key };
}

/**
 * Several test files give the same register row of the same region (the Matrix cell is one row per register, level and region) to their own
 * holders in the one shared database, and each regCell replaces the cell of the file before. Put this team's holders back and run `fn`; if the
 * answer is 403 not_eligible_holder (another file took the cell in between), put them back and run `fn` again, up to 6 times.
 */
export async function withHolders<T extends { status: number; body?: unknown }>(db: PgClient, t: Team, fn: () => PromiseLike<T>): Promise<T> {
  let res!: T;
  for (let i = 0; i < 6; i++) {
    await regCell(db, t.key, t.region, 'entry', { user: [t.entry.user.id] });
    await regCell(db, t.key, t.region, 'review', { user: [t.review.user.id] });
    await regCell(db, t.key, t.region, 'approve', { user: [t.approve.user.id] });
    res = await fn();
    if (res.status !== 403 || (res.body as { code?: string } | undefined)?.code !== 'not_eligible_holder') return res;
  }
  return res;
}

/** The same team on another site of the region (Grid power and Optical fiber have one logical record per site). */
export async function otherSite(db: PgClient, t: Team): Promise<Team> {
  const site = await makeSite(db, t.region, { prefix: 'REG' });
  await db.query(`UPDATE sites SET scope_grid_power = 'yes', scope_optical_fiber = 'yes' WHERE id = $1`, [site.id]);
  return { ...t, site };
}

export const recPath = (key: string, id?: string, tail = ''): string => `/registers/${key}/records${id ? `/${id}` : ''}${tail}`;

export const post = (api: Api, key: string, id: string, action: string, version: number, body?: unknown): request.Test =>
  api.call('post', recPath(key, id, `/${action}`), body, { 'If-Match': `"${version}"` });

export const patch = (api: Api, key: string, id: string, version: number, body: unknown): request.Test =>
  api.call('patch', recPath(key, id), body, { 'If-Match': `"${version}"` });

export const PROC = { scope: 'CW', delivery: 'Outsourced', pr_no: 'PR-1001', pr_date: '2026-01-05', order_status: 'Open' };
export const GRID_POWER = { pr_no: 'GP-1', request_date: '2026-01-05' };
/** Migration 0042: the Optical fiber register holds execution only (the request is a Procurement record of scope Optical fiber, OPTICAL_FIBER_PR). */
export const OPTICAL_FIBER = { link_received_date: '2026-01-05', fiber_status: 'Exchange' };
export const OPTICAL_FIBER_PR = { scope: 'OPTICAL_FIBER', delivery: 'Outsourced', pr_no: 'HPR-1', pr_date: '2026-01-05', optical_fiber_approval_date: '2026-01-12', order_status: 'Open' };
export const PERMIT_CW = { permit_type: 'Access - CW', status: 'Approved', valid_from: '2025-12-01', valid_to: '2034-12-31' };
/** Migration 12610: risks and change control carry the mandatory PMO linkage on every record. */
export const PMO_LINKAGE_RISKS_CHANGE = { project_ref: 'P1', plan_item_ref: 'PLAN-1', pmo_request_ref: 'REQ-1', responsible_user: '00000000-0000-4000-8000-000000000001', due_date: '2027-01-01' };
/** Migration 12611: issues and quality carry the mandatory PMO linkage on every record. */
export const PMO_LINKAGE = { project_ref: 'P1', plan_item_ref: 'PLAN-1', pmo_request_ref: 'REQ-1', responsible_user: '00000000-0000-4000-8000-000000000001', due_date: '2027-01-01' };

/** Creates a record as the team's entry holder and returns its body. */
export async function createRec(t: Team, data: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const full: Record<string, unknown> = t.key === 'issues' || t.key === 'quality' ? { ...PMO_LINKAGE, ...data }
    : t.key === 'risks' || t.key === 'change_control' ? { ...PMO_LINKAGE_RISKS_CHANGE, ...data } : { ...data };
  if (full.responsible_user === '00000000-0000-4000-8000-000000000001') full.responsible_user = t.entry.user.id;
  const res = await t.entry.api.call('post', recPath(t.key), { site_id: t.site.id, data: full, ...extra });
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, any>;
}

/** Submits and approves a record through the team's holders of L1 (Data Entry) and L2 (Data Reviewer & Approver). Returns the final body. */
export async function approveAll(t: Team, id: string, version: number): Promise<Record<string, any>> {
  let res = await post(t.entry.api, t.key, id, 'submit', version);
  if (res.status !== 200) throw new Error(`submit failed: ${res.status} ${JSON.stringify(res.body)}`);
  await t.approve.api.stepUp(t.approve.user.password);
  res = await post(t.approve.api, t.key, id, 'approve', res.body.version);
  if (res.status !== 200) throw new Error(`approve failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, any>;
}

/** Like approveAll, but follows the record's own level count (a parallel suite may change the level count of a register row). */
export async function approveFlex(t: Team, id: string, version: number): Promise<Record<string, any>> {
  let res = await post(t.entry.api, t.key, id, 'submit', version);
  if (res.status !== 200) throw new Error(`submit failed: ${res.status} ${JSON.stringify(res.body)}`);
  for (let i = 0; i < 4 && res.body.state !== 'approved'; i++) {
    if (res.body.state === 'in_review') res = await post(t.review.api, t.key, id, 'review', res.body.version);
    else {
      await t.approve.api.stepUp(t.approve.user.password);
      res = await post(t.approve.api, t.key, id, 'approve', res.body.version);
    }
    if (res.status !== 200) throw new Error(`${i}: transition failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body as Record<string, any>;
}
