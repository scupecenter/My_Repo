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
