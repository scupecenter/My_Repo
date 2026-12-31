import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkCapacity, freeHeightBands, inspectionOverdue, loadUnits,
} from '../src/gis/structures';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312315_feat20_structures.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312315_feat20_structures/migration.sql'),
  'utf8');

describe('FEAT-20 tower and roof capacity record', () => {
  it('accept: a tenant above the limit is blocked until a newer assessment', () => {
    const blocked = checkCapacity({
      maxLoadUnits: 100, currentLoadUnits: 90, addedLoadUnits: 20,
      assessmentUtilisationPct: 90, assessmentValid: true, limitPct: 100,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.requiresNewAnalysis).toBe(true);
    expect(blocked.projectedUtilisationPct).toBe(110);
    const noAssessment = checkCapacity({
      maxLoadUnits: 100, currentLoadUnits: 10, addedLoadUnits: 5,
      assessmentUtilisationPct: null, assessmentValid: false, limitPct: 100,
    });
    expect(noAssessment.allowed).toBe(false);
    const ok = checkCapacity({
      maxLoadUnits: 100, currentLoadUnits: 50, addedLoadUnits: 20,
      assessmentUtilisationPct: 50, assessmentValid: true, limitPct: 100,
    });
    expect(ok.allowed).toBe(true);
  });

  it('load units, free height positions and inspection overdue', () => {
    const loads = [
      { id: '1', heightM: 40, windAreaM2: 2, weightKg: 100, state: 'existing' as const },
      { id: '2', heightM: 10, windAreaM2: 1, weightKg: 50, state: 'removed' as const },
    ];
    expect(loadUnits(loads)).toBe(8.1);
    const bands = freeHeightBands(50, loads);
    expect(bands.find((b) => b.fromM === 40)?.free).toBe(false);
    expect(bands.find((b) => b.fromM === 0)?.free).toBe(true);
    expect(inspectionOverdue('2026-01-01', '2026-12-31')).toBe(true);
  });

  it('migration+mirror identical; structures, loads, assessments, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'structures', 'structure_loads', 'structure_assessments', 'structure_check',
      'design_wind', 'utilisation_pct', 'sites.structures', '"enabled":false',
      'CW_ENG', 'RF_ENG', 'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});
