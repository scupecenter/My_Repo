import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  blockedReasons, bookingKinds, canAccept, evaluateCandidates,
  type DispatchCandidate,
} from '../src/gis/field-dispatch';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312320_feat26_field_dispatch.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312320_feat26_field_dispatch/migration.sql'),
  'utf8');

const base: DispatchCandidate = {
  workKind: 'ticket', workId: 'W-1', requiredSkill: 'climbing',
  towerWork: true, teamId: 'T-1', personName: 'Ali',
  skillValidUntil: '2027-12-31', certificateValidUntil: '2027-12-31',
  permitValid: true, accessValid: true, partsReserved: true,
  vehicleId: 'V-1', vehicleLegal: true, weatherOk: true,
  hoursUsed: 2, hoursLimit: 12, travelKm: 20, loadCount: 1,
};

describe('FEAT-26 field dispatch', () => {
  it('accept: expired climbing certificate is never proposed, reason shown', () => {
    const expired = { ...base, certificateValidUntil: '2026-01-01' };
    expect(blockedReasons(expired, '2026-12-31'))
      .toContain('climbing_certificate_expired');
    const [result] = evaluateCandidates([expired], '2026-12-31');
    expect(result?.state).toBe('blocked');
    expect(sql).toContain('climbing_certificate_expired');
  });

  it('accept: accepting one proposal makes all bookings or none', () => {
    expect(bookingKinds()).toEqual(['team', 'vehicle', 'parts', 'permit']);
    expect(canAccept({ state: 'proposed', blockedReasons: [] }, [], 'T-1', 'V-1'))
      .toBe(true);
    expect(canAccept({ state: 'proposed', blockedReasons: [] },
      [{ kind: 'vehicle', ref: 'V-1' }], 'T-1', 'V-1')).toBe(false);
    expect(canAccept(
      { state: 'blocked', blockedReasons: ['permit_missing'] }, [], 'T-1', 'V-1'))
      .toBe(false);
    expect(sql).toContain('all bookings or none');
    expect(sql).toContain("INSERT INTO public.dispatch_bookings");
  });

  it('every block is collected together and clear candidates rank by score', () => {
    const blocked = blockedReasons({
      ...base, permitValid: false, partsReserved: false, vehicleLegal: false,
      weatherOk: false, hoursUsed: 12, accessValid: false,
      skillValidUntil: '2026-01-01',
    }, '2026-12-31');
    expect(blocked).toEqual(expect.arrayContaining([
      'skill_expired:climbing', 'permit_missing', 'access_missing',
      'parts_not_reserved', 'vehicle_not_legal', 'weather_unsafe',
      'hours_limit_reached',
    ]));
    const ranked = evaluateCandidates(
      [{ ...base, travelKm: 80 }, { ...base, personName: 'Omar', travelKm: 5 }],
      '2026-12-31');
    expect(ranked[0]?.candidate.personName).toBe('Omar');
    expect(ranked[0]?.state).toBe('proposed');
  });

  it('migration+mirror identical; runs, proposals, bookings, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'dispatch_runs', 'dispatch_candidates', 'dispatch_proposals',
      'dispatch_bookings', 'dispatch_blocked_reasons', 'dispatch_evaluate',
      'dispatch_proposal_accept', 'dispatch.auto', '"enabled":false',
      'DISPATCHER', 'OM_MANAGER', 'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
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
describe('FEAT-26 execution proof as sham_app', () => {
  it('dispatch run save when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'dispatch.auto'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.dispatch_run_save($1::jsonb, 'feat26 exec test') AS j`,
        [JSON.stringify({"code": "EXEC-DSP-1", "run_date": "2027-01-10", "region": "exec-region", "candidates": []})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-DSP-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.dispatch_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-DSP-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.dispatch_runs WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.dispatch_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-DSP-1');
      await expectRefused(() => execDb.query(
        `SELECT public.dispatch_run_save($1::jsonb, 'feat26 anon')`,
        [JSON.stringify({"code": "EXEC-DSP-1", "run_date": "2027-01-10", "region": "exec-region", "candidates": []})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
