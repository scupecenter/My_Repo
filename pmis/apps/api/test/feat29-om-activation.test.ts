import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FLOW_KINDS, LANDING_ORDER, OM_PACK_KEYS, RETIRED_DUPLICATES,
  canLand, financeCorrected, flowComplete, packComplete,
} from '../src/advanced-ops/om-activation';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312324_feat29_om_activation.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312324_feat29_om_activation/migration.sql'),
  'utf8');

describe('FEAT-29 O&M activation', () => {
  it('one ordered landing set; duplicates retired; order enforced', () => {
    expect(LANDING_ORDER).toEqual([4466, 4481, 4472, 4463, 4482, 4462, 4476, 3802]);
    expect(RETIRED_DUPLICATES).toEqual([977, 3106]);
    const steps = LANDING_ORDER.map((pr, i) => ({ pr, order: i + 1, state: 'pending' }));
    expect(canLand(steps, 4466)).toBe(true);
    expect(canLand(steps, 4463)).toBe(false);
    steps[0].state = 'landed'; steps[1].state = 'landed'; steps[2].state = 'landed';
    expect(canLand(steps, 4463)).toBe(true);
    expect(sql).toContain('om_landing_steps');
    expect(sql).toContain('om_pm_plans');
  });

  it('om pack filled; finance_control corrected to a finance key', () => {
    expect(packComplete(OM_PACK_KEYS)).toBe(true);
    expect(packComplete(['om.operations'])).toBe(false);
    expect(financeCorrected(['finance.control'])).toBe(true);
    expect(financeCorrected(['pmo.project_orchestration'])).toBe(false);
    expect(sql).toContain("'om','om.operations'");
    expect(sql).toContain("'finance_control','finance.control'");
  });

  it('accept: alarm to ticket dispatch spare closure cost, chained ids', () => {
    expect(flowComplete(FLOW_KINDS)).toBe(true);
    expect(flowComplete(['alarm', 'ticket'])).toBe(false);
    expect(sql).toContain('om_alarm_to_closure');
    expect(sql).toContain('parent_step_id');
  });

  it('migration+mirror identical; settings OFF; RLS definer', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'om_activation_flows', 'om.activation', '"enabled":false',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
      'public.app_actor() IS NOT NULL',
    ]) expect(sql).toContain(needle);
    expect(sql).not.toContain('USING (true)');
    expect(sql).not.toContain('WITH CHECK (true)');
  });
});
