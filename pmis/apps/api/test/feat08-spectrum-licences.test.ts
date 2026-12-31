import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bandWithinLicence, expiryBucket, licenceValidOn, onAirGate, reassessmentDue,
} from '../src/gis/spectrum-licences';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312307_feat08_spectrum_licences.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312307_feat08_spectrum_licences/migration.sql'),
  'utf8');

describe('FEAT-08 spectrum and station licences', () => {
  it('block mode refuses On-Air and names the missing record', () => {
    const check = {
      valid: false,
      missing: [{ record: 'station_licence', detail: 'no valid station licence' }],
    };
    const gate = onAirGate(check, 'block');
    expect(gate.allowed).toBe(false);
    expect(gate.refusal).toContain('station_licence');
    expect(onAirGate(check, 'warn').allowed).toBe(true);
    expect(onAirGate({ valid: true, missing: [] }, 'block').allowed).toBe(true);
  });

  it('licence validity window and design band inside the licensed range', () => {
    const licence = { state: 'active', valid_from: '2026-01-01', valid_to: '2026-12-31' };
    expect(licenceValidOn(licence, '2026-06-01')).toBe(true);
    expect(licenceValidOn(licence, '2027-01-01')).toBe(false);
    expect(bandWithinLicence({ band_low_mhz: 1800, band_high_mhz: 1880 }, 1820, 1840)).toBe(true);
    expect(bandWithinLicence({ band_low_mhz: 1800, band_high_mhz: 1880 }, 1870, 1900)).toBe(false);
  });

  it('expiry radar buckets 180/90/30 and reassessment on power or height change', () => {
    expect(expiryBucket(12)).toBe(30);
    expect(expiryBucket(60)).toBe(90);
    expect(expiryBucket(150)).toBe(180);
    expect(expiryBucket(400)).toBeNull();
    expect(reassessmentDue({ power_w: 40, antenna_height_m: 30 },
      { power_w: 60, antenna_height_m: 30 })).toBe(true);
    expect(reassessmentDue({ power_w: 40, antenna_height_m: 30 },
      { power_w: 40, antenna_height_m: 30 })).toBe(false);
  });

  it('migration+mirror identical; registers, gate, radar, fee drafts, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const t of ['spectrum_licences', 'station_licences',
      'emission_assessments', 'spectrum_fee_drafts']) {
      expect(sql).toContain(t);
    }
    expect(sql).toContain('spectrum_on_air_gate');
    expect(sql).toContain('On-Air refused: missing');
    expect(sql).toContain('outside the licensed range');
    expect(sql).toContain('spectrum_expiry_radar');
    expect(sql).toContain('regulatory.spectrum');
    expect(sql).toContain('"enabled":false');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('SECURITY DEFINER');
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
describe('FEAT-08 execution proof as sham_app', () => {
  it('licence save, dashboard read, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const lic = await asApp(async () => (await execDb.query(
        `SELECT public.spectrum_licence_save($1::jsonb, 'feat08 exec') AS j`,
        [JSON.stringify({ licence_no: 'EXEC-LIC-1', authority: 'exec-authority', band_low_mhz: 1800, band_high_mhz: 1880, technology: 'lte', holder: 'exec-holder', valid_from: '2027-01-01', valid_to: '2030-01-01', fee: 100, currency: 'LYD', state: 'active' })])).rows[0].j);
      expect(lic.licence_no).toBe('EXEC-LIC-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.spectrum_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-LIC-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.spectrum_licences WHERE id = $1`, [lic.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.spectrum_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-LIC-1');
      await expectRefused(() => execDb.query(
        `SELECT public.spectrum_licence_save($1::jsonb, 'feat08 anon')`,
        [JSON.stringify({ licence_no: 'ANON-1', authority: 'x', band_low_mhz: 1, band_high_mhz: 2, holder: 'x', valid_from: '2027-01-01', valid_to: '2028-01-01' })]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
