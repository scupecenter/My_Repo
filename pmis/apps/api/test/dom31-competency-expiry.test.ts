import { describe, expect, it } from 'vitest';
import { trainingNeedsSummary, type TrainingNeed } from '../src/registers/competency.rules';

/** DOM-31: expired competency warns/blocks — radar 60/30/7 to holder
 * and manager, PTW guard on executor+supervisor, field assignment
 * warn/block, and this training-need list summary. */
const need = (days: number, manager: string | null = 'm1'): TrainingNeed => ({
  record_id: `r${days}`, competency: 'Working at height', competency_level: 'Practitioner',
  expiry_date: '2027-01-01', days_left: days, holder_user: 'u1', holder_name: 'Holder',
  manager_user: manager, manager_name: manager ? 'Manager' : null,
});

describe('DOM-31 training needs summary', () => {
  it('buckets expired and the 7/30/60 radar steps', () => {
    const s = trainingNeedsSummary([need(-3), need(0), need(7), need(30), need(60), need(90)]);
    expect(s).toEqual({
      total: 6, expired: 1, expiring_7: 2, expiring_30: 1,
      expiring_60: 1, without_manager: 0,
    });
  });
  it('counts needs with no manager to notify', () => {
    expect(trainingNeedsSummary([need(10, null)]).without_manager).toBe(1);
  });
  it('empty list is all zero', () => {
    expect(trainingNeedsSummary([]).total).toBe(0);
  });
});

// ---- DOM-31 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-31 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['competency_training_needs_json'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.competency_training_needs_json(60) AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.competency_expiry_notify(current_date,ARRAY[60,30,7],7) AS j"))).rejects.toThrow(/actor|privilege|job/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
