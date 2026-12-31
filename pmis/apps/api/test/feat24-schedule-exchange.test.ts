import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  comparePlans, exportMspdi, exportXer, parseMspdi, parseXer,
  scheduleQuality, type ScheduleTask,
} from '../src/rollout-plan/schedule-exchange';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312318_feat24_schedule_exchange.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312318_feat24_schedule_exchange/migration.sql'),
  'utf8');

function chain(count: number): ScheduleTask[] {
  return Array.from({ length: count }, (_, i) => ({
    externalId: String(i + 1), name: `Task ${i + 1}`,
    start: `2027-01-${String((i % 28) + 1).padStart(2, '0')}`,
    finish: `2027-02-${String((i % 28) + 1).padStart(2, '0')}`,
    durationDays: 5, predecessors: i === 0 ? [] : [String(i)],
    constraintKind: null, isMilestone: false, percentComplete: 0,
  }));
}

describe('FEAT-24 schedule exchange', () => {
  it('accept: a sample XER with 500 tasks round-trips dates and links', () => {
    const tasks = chain(500);
    const back = parseXer(exportXer(tasks));
    expect(back).toHaveLength(500);
    expect(back.map((t) => [t.externalId, t.start, t.finish, t.predecessors.join(',')]))
      .toEqual(tasks.map((t) => [t.externalId, t.start, t.finish, t.predecessors.join(',')]));
  });

  it('MSPDI round-trips and contractor comparison lists differences', () => {
    const tasks = chain(3);
    const back = parseMspdi(exportMspdi(tasks));
    expect(back).toHaveLength(3);
    expect(back[2]?.predecessors).toEqual(['2']);
    const changed = tasks.map((t) => t.externalId === '2'
      ? { ...t, finish: '2027-03-01' } : t);
    expect(comparePlans(changed, tasks)).toEqual([{
      externalId: '2', field: 'finish',
      contractor: '2027-03-01', internal: tasks[1]!.finish,
    }]);
  });

  it('accept: a plan with open ends scores lower and lists them', () => {
    const linked = scheduleQuality(chain(4), '2026-12-31');
    const open: ScheduleTask[] = chain(4).map((t) => ({ ...t, predecessors: [] }));
    const openQuality = scheduleQuality(open, '2026-12-31');
    expect(openQuality.score).toBeLessThan(linked.score);
    expect(openQuality.findings.some((f) => f.kind === 'open_end')).toBe(true);
    expect(openQuality.findings.some((f) => f.kind === 'missing_logic')).toBe(true);
  });

  it('quality checks: negative float, long task, hard date, late unfinished', () => {
    const tasks: ScheduleTask[] = [
      { externalId: '1', name: 'A', start: '2026-01-01', finish: '2026-01-11',
        durationDays: 10, predecessors: [], constraintKind: null,
        isMilestone: false, percentComplete: 50 },
      { externalId: '2', name: 'B', start: '2026-01-05', finish: '2026-01-15',
        durationDays: 60, predecessors: ['1'], constraintKind: 'MSO',
        isMilestone: false, percentComplete: 0 },
    ];
    const kinds = scheduleQuality(tasks, '2026-12-31').findings.map((f) => f.kind);
    expect(kinds).toContain('negative_float');
    expect(kinds).toContain('long_task');
    expect(kinds).toContain('hard_date');
    expect(kinds).toContain('late_unfinished');
  });

  it('migration+mirror identical; exchanges, lines, quality, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'schedule_exchanges', 'schedule_exchange_lines', 'schedule_quality_checks',
      'rollout_plan_lines', 'pmo_wbs_dependencies', 'schedule.exchange',
      '"enabled":false', 'PLANNER', 'PMO_MANAGER',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('FEAT-24 execution proof as sham_app', () => {
  it('schedule exchange preview when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'schedule.exchange'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.schedule_exchange_preview($1::jsonb, 'feat24 exec test') AS j`,
        [JSON.stringify({"code": "EXEC-SCH-1", "format": "mspdi", "direction": "import", "file_name": "exec.xml", "tasks": [{"externalId": "T1", "name": "exec task", "start": "2027-01-01", "finish": "2027-01-05", "durationDays": 4}], "quality": {"score": 90}})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-SCH-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.schedule_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-SCH-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.schedule_exchanges WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.schedule_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-SCH-1');
      await expectRefused(() => execDb.query(
        `SELECT public.schedule_exchange_preview($1::jsonb, 'feat24 anon')`,
        [JSON.stringify({"code": "EXEC-SCH-1", "format": "mspdi", "direction": "import", "file_name": "exec.xml", "tasks": [{"externalId": "T1", "name": "exec task", "start": "2027-01-01", "finish": "2027-01-05", "durationDays": 4}], "quality": {"score": 90}})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
