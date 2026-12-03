import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENTITY_KINDS } from '../src/relations/entity-related.rules';

// decRC-1: the rollout scan lists every entity kind and every register (FR-1, FR-2, FR-4).
const REGISTERS = ['acquisition', 'as_built', 'car_dispatcher', 'change_control', 'contract_boq', 'contractors', 'daily_plan', 'deliverables', 'dismantle', 'financial_advances', 'gecol', 'hlc', 'incidents', 'invoices', 'issues', 'lessons_learned', 'meetings', 'permits_hse', 'permits_hse_acq', 'permits_hse_om', 'permits_hse_te', 'procurement', 'procurement_hlc', 'quality', 'readiness_handover', 'rf_design', 'risks', 'site_creation', 'tools_equipment', 'warehouse', 'warranty_dlp'];
const doc = readFileSync(resolve(__dirname, '../../../docs/plans/specs/fr-rollout-scan.md'), 'utf8');

describe('FR rollout scan spec', () => {
  it('names every entity kind', () => {
    for (const k of ENTITY_KINDS) expect(doc, k).toContain('| ' + k + ' |');
  });
  it('names every seeded register', () => {
    for (const r of REGISTERS) expect(doc, r).toContain('| `' + r + '` |');
  });
  it('does not claim a new table', () => {
    expect(doc).toContain('HELD for Ahmed');
  });
});
