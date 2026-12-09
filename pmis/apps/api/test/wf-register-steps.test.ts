import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDbWfe } from './helpers';
import { Actor, actor, etag, plainAdmin } from './wf-helpers';

/**
 * Migration 9551 (plan 2026-11-15 F16, batch 5 point 2): a register (Car Dispatcher, Financial Advances, any active register) is placed
 * in a workflow version as a step with a position and dependencies on tasks and milestones. Placement only: no state, no gating; the
 * read adds the register's derived status from its own record approvals. Shares the WFE database with the editor suite.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_WFE as string });
  db = await superDbWfe();
  await db.query(`UPDATE register_definitions SET is_active = true WHERE register_key IN ('car_dispatcher', 'financial_advances')`);
  admin = await plainAdmin(app, db, true);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'entry' });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const REASON = 'The dispatcher and the advances join the workflow';
const BASE = '/workflow/versions';
const hdr = (t: string): Record<string, string> => ({ 'If-Match': t });
const tagOf = async (a: Actor, v: number): Promise<string> => {
  const r = await a.api.call('get', `${BASE}/${v}`);
  expect(r.status).toBe(200);
  return etag(r);
};

let pred = '';
let succ = '';

describe('register steps in the workflow editor (9551)', () => {
  it('previews a placement (admin only) and refuses unknown codes and cycles', async () => {
    const v1 = await admin.api.call('get', `${BASE}/1`);
    const s = v1.body.placements.find((x: { is_active: boolean; predecessors: string[] }) => x.is_active && x.predecessors.length > 0);
    succ = s.task_code;
    pred = s.predecessors[0];
    const pv = await admin.api.call('post', `${BASE}/1/register-steps/preview`, { after_code: pred, predecessors: [pred], successors: [succ] });
    expect(pv.status).toBe(200);
    expect(pv.body).toMatchObject({ valid: true, after_code: pred, predecessors: [pred], successors: [succ] });
    expect((await plain.api.call('post', `${BASE}/1/register-steps/preview`, { after_code: pred })).status).toBe(403);
    const unknown = await admin.api.call('post', `${BASE}/1/register-steps/preview`, { predecessors: ['NO-SUCH-TASK'] });
    expect(unknown.body.valid).toBe(false);
    expect(unknown.body.errors[0]).toMatchObject({ path: '/predecessors', code: 'unknown' });
    const cyc = await admin.api.call('post', `${BASE}/1/register-steps/preview`, { predecessors: [succ], successors: [pred] });
    expect(cyc.body.valid).toBe(false);
    expect(cyc.body.errors[0]).toMatchObject({ path: '/successors', code: 'cycle' });
  });

  it('refuses the insert to a non-admin (403), without If-Match (428) and without step-up (401)', async () => {
    const t = await tagOf(admin, 1);
    const body = { register: 'car_dispatcher', after_code: pred, predecessors: [pred], successors: [succ], reason: REASON };
    expect((await plain.api.call('post', `${BASE}/1/register-steps`, body, hdr(t))).status).toBe(403);
    expect((await admin.api.call('post', `${BASE}/1/register-steps`, body)).status).toBe(428);
    expect((await noStep.api.call('post', `${BASE}/1/register-steps`, body, hdr(t))).status).toBe(401);
  });

  it('places the register, reads it back with its links and derived status, and refuses a duplicate', async () => {
    const r = await admin.api.call('post', `${BASE}/1/register-steps`,
      { register: 'car_dispatcher', after_code: pred, predecessors: [pred], successors: [succ], reason: REASON }, hdr(await tagOf(admin, 1)));
    expect(r.status).toBe(201);
    expect(r.body.register_key).toBe('car_dispatcher');
    const list = await admin.api.call('get', `${BASE}/1/register-steps`);
    expect(list.status).toBe(200);
    const step = list.body.steps.find((x: { register_key: string }) => x.register_key === 'car_dispatcher');
    expect(step).toMatchObject({ register_key: 'car_dispatcher', after_code: pred, predecessors: [pred], successors: [succ] });
    expect(typeof step.status.entry).toBe('number');
    expect(typeof step.status.approved).toBe('number');
    const dup = await admin.api.call('post', `${BASE}/1/register-steps`,
      { register: 'car_dispatcher', reason: REASON }, hdr(await tagOf(admin, 1)));
    expect(dup.status).toBe(422);
    expect(dup.body.errors[0]).toMatchObject({ path: '/register', code: 'exists' });
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'workflow_register_step_insert' AND entity_id = 'car_dispatcher'`);
    expect(audit.rowCount).toBeGreaterThanOrEqual(1);
  });

  it('copies the steps into a new draft and removes one there', async () => {
    const mk = await admin.api.call('post', BASE, { parent_version: 1, reason: REASON });
    expect(mk.status).toBe(201);
    const draft = mk.body.version as number;
    const steps = await admin.api.call('get', `${BASE}/${draft}/register-steps`);
    expect(steps.body.steps.some((x: { register_key: string }) => x.register_key === 'car_dispatcher')).toBe(true);
    const rm = await admin.api.call('post', `${BASE}/${draft}/register-steps/remove`, { register: 'car_dispatcher', reason: REASON }, hdr(await tagOf(admin, draft)));
    expect(rm.status).toBe(200);
    expect(rm.body.removed).toBe(true);
    const after = await admin.api.call('get', `${BASE}/${draft}/register-steps`);
    expect(after.body.steps.some((x: { register_key: string }) => x.register_key === 'car_dispatcher')).toBe(false);
    const gone = await admin.api.call('post', `${BASE}/${draft}/register-steps/remove`, { register: 'car_dispatcher', reason: REASON }, hdr(await tagOf(admin, draft)));
    expect(gone.status).toBe(422);
    // clean up: the draft leaves with its step links
    const del = await admin.api.call('post', `${BASE}/${draft}/discard`, { reason: REASON }, hdr(await tagOf(admin, draft)));
    expect(del.status).toBe(200);
  });
});
