import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  escalationLevelsDue, labourLineAmount, vendorDeductionDraft,
} from '../src/om/om-fac.rules';

/** AUTO-16 (12846): escalation ladder + ticket cost capture. */
describe('om escalation and cost (12846)', () => {
  it('ladder levels due by elapsed percentage', () => {
    const ladder = [
      { after_pct: 80, to: 'NOC_LEAD' },
      { after_pct: 100, to: 'OM_MANAGER' },
      { after_pct: 150, to: 'group:directors' },
    ];
    expect(escalationLevelsDue(ladder, 50)).toEqual([]);
    expect(escalationLevelsDue(ladder, 100)).toEqual([1, 2]);
    expect(escalationLevelsDue([], 500)).toEqual([]);
  });
  it('labour and deduction amounts', () => {
    expect(labourLineAmount(2.5, 40)).toBe(100);
    expect(vendorDeductionDraft(1000, 5)).toBe(50);
  });
  it('migration mirror identical; tick, events table, job present', () => {
    const sql = readFileSync(
      join(__dirname, '../prisma/migrations/202701021248_om_escalation_cost/migration.sql'), 'utf8');
    const mirror = readFileSync(
      join(__dirname, '../../../db/sql/202701021248_om_escalation_cost.sql'), 'utf8');
    expect(mirror).toBe(sql);
    expect(sql).toContain('om_ticket_escalation_tick');
    expect(sql).toContain('om_ticket_cost_capture');
    expect(sql).toContain('escalation_events');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain("'om_escalation_cost'");
    expect(sql).not.toContain('pg_get_functiondef');
    expect(sql).not.toContain('pmis_definer');
    const jobs = readFileSync(join(__dirname, '../src/jobs/jobs.service.ts'), 'utf8');
    expect(jobs).toContain('om_escalation_cost_tick()');
  });
  it('AUTO-16 tail 12894: idempotency value, source key, mirror identical', () => {
    const sql = readFileSync(
      join(__dirname, '../prisma/migrations/202701021249_om_escalation_cost_tail/migration.sql'), 'utf8');
    const mirror = readFileSync(
      join(__dirname, '../../../db/sql/202701021249_om_escalation_cost_tail.sql'), 'utf8');
    expect(mirror).toBe(sql);
    expect(sql).toContain('work_order_entity_id');
    expect(sql).toContain("nullif(btrim(coalesce(p_input ->> 'idempotency_key'");
    expect(sql).toContain('om.sla_policies');
    expect(sql).not.toContain('pg_get_functiondef');
    expect(sql).not.toContain('pmis_definer');
    const src = readFileSync(
      join(__dirname, '../../../db/sql/202701021251_om_fac_retention_warranty.sql'), 'utf8');
    expect(src).not.toContain("integer)',, '");
  });
});
