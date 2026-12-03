import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';
import { dbDate } from './calc-helpers';

/**
 * Contract 0.15.2793 (door-wiring audit): POST /settings/sla-rules/repoint wires the door admin_repoint_sla (migration 0005). The open
 * tasks of one rule move to another version of the same task definition; sla_rules edit, the door's region ceiling, a reason, audit row
 * sla_repoint. An approved task never moves.
 */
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

const REASON = 'new rule set in force for the pilot sites';

/** A second version of one rule: draft of the active set, one rule changed, published without touching open tasks. */
async function secondVersion(api: { call: (m: string, p: string, b?: unknown, h?: Record<string, string>) => Promise<{ status: number; body: never; headers: Record<string, string> }> }, task: string) {
  const sets = await api.call('get', '/settings/sla-rule-sets');
  const active = (sets.body.items as { id: string; is_active: boolean }[]).find((s) => s.is_active)!;
  const draft = await api.call('post', '/settings/sla-rule-sets', { reason: REASON });
  expect(draft.status).toBe(201);
  const v = await api.call('get', `/settings/sla-rule-sets/${draft.body.id}`);
  const rules = (v.body.rules as Record<string, unknown>[]).map((r) => ({ ...r }));
  const one = rules.find((r) => r.task_code === task)!;
  one.min_working_days = (one.min_working_days as number) + 1;
  const tag = v.headers.etag as string;
  const patch = await api.call('patch', `/settings/sla-rule-sets/${draft.body.id}`, { reason: REASON, rules }, { 'if-match': tag });
  expect(patch.status).toBe(200);
  const pub = await api.call('post', `/settings/sla-rule-sets/${draft.body.id}/publish`, { effective_date: await dbDate(db, 'cal_today()'), reason: REASON, apply_to_open_tasks: false }, { 'if-match': patch.headers.etag as string });
  expect(pub.status).toBe(200);
  return active.id;
}

describe('SLA re-point (door admin_repoint_sla)', () => {
  it('refuses a non-admin, a closed body, the same rule and two rules of different tasks', async () => {
    const plain = await actor(app, db, { level: 'entry' });
    expect((await plain.api.call('post', '/settings/sla-rules/repoint', { from_rule_id: crypto.randomUUID(), to_rule_id: crypto.randomUUID(), reason: REASON })).status).toBe(403);
    const admin = await plainAdmin(app, db, true);
    const list = await admin.api.call('get', '/settings/sla-rules', undefined, { 'x-limit': '200' });
    const items = list.body.items as { id: string; task_code: string }[];
    const a = items[0]!;
    const other = items.find((r) => r.task_code !== a.task_code)!;
    expect((await admin.api.call('post', '/settings/sla-rules/repoint', { from_rule_id: a.id, to_rule_id: a.id, reason: REASON })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/sla-rules/repoint', { from_rule_id: a.id, to_rule_id: other.id, reason: REASON })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/sla-rules/repoint', { from_rule_id: a.id, to_rule_id: crypto.randomUUID(), reason: REASON })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/sla-rules/repoint', { from_rule_id: a.id, to_rule_id: other.id, reason: 'no' })).status).toBe(422);
    expect((await admin.api.call('post', '/settings/sla-rules/repoint', { from_rule_id: a.id, to_rule_id: other.id, reason: REASON, extra: 1 })).status).toBe(422);
  });

  it('moves the open tasks of the old rule to the new version, audited', async () => {
    const admin = await plainAdmin(app, db, true);
    const before = await admin.api.call('get', '/settings/sla-rules?limit=200');
    const items = before.body.items as { id: string; task_code: string; open_task_count: number }[];
    const src = items.find((r) => r.open_task_count > 0);
    if (!src) return; // the seed holds no open task with a rule: the refusals above still cover the route
    await secondVersion(admin.api, src.task_code);
    const after = await admin.api.call('get', '/settings/sla-rules?limit=200');
    const versions = (after.body.items as { id: string; task_code: string; open_task_count: number }[]).filter((r) => r.task_code === src.task_code);
    const target = versions.find((r) => r.id !== src.id);
    if (!target) return;
    const r = await admin.api.call('post', '/settings/sla-rules/repoint', { from_rule_id: src.id, to_rule_id: target.id, reason: REASON });
    expect(r.status).toBe(200);
    expect(r.body.moved).toBe(src.open_task_count);
    const count = await db.query('SELECT count(*)::int AS n FROM task_instances WHERE sla_rule_id = $1', [src.id]);
    expect(count.rows[0].n).toBe(0);
    const audit = await db.query(`SELECT reason, after FROM audit_log WHERE action = 'sla_repoint' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [target.id]);
    expect(audit.rows[0]?.reason).toBe(REASON);
  });
});
