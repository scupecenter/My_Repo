import { describe, expect, it } from 'vitest';
import { alertRuleTargetHref } from './alertRuleTargets';
import type { AlertRule } from '@/api/types';

const rule = (kind: AlertRule['kind'], params: Record<string, unknown> = {}, link: string | null = null): Pick<AlertRule, 'kind' | 'params' | 'link'> =>
  ({ kind, params, link });

const REC = '90000000-0000-4000-8000-000000000099';
const SITE = '50000000-0000-4000-8000-000000000001';

/** AT-02: every firing-target shape alert_rules_run writes resolves to the page that holds it — or to nothing, never to a guess. */
describe('alertRuleTargetHref', () => {
  it('links a record-kind firing to its register record', () => {
    expect(alertRuleTargetHref(rule('record_idle', { register_key: 'issues' }), REC)).toBe(`/registers/issues?record=${REC}`);
    expect(alertRuleTargetHref(rule('date_approaching', { register_key: 'change_control' }), REC)).toBe(`/registers/change_control?record=${REC}`);
    expect(alertRuleTargetHref(rule('result_failed', { register_key: 'quality' }), REC)).toBe(`/registers/quality?record=${REC}`);
    // advance_unsettled / invoice_due_soon carry no register_key in their params: the register is fixed by the kind (0408)
    expect(alertRuleTargetHref(rule('advance_unsettled'), REC)).toBe(`/registers/financial_advances?record=${REC}`);
    expect(alertRuleTargetHref(rule('invoice_due_soon'), REC)).toBe(`/registers/invoices?record=${REC}`);
  });

  it('links a stuck site to the site and a DLP firing to the site task grid filtered by its code', () => {
    expect(alertRuleTargetHref(rule('stuck_site'), SITE)).toBe(`/sites/${SITE}`);
    expect(alertRuleTargetHref(rule('dlp_ending'), `${SITE}:B15`)).toBe(`/sites/${SITE}?tq=B15`);
  });

  it('links a link-health firing (register.field) to the register whose links broke', () => {
    expect(alertRuleTargetHref(rule('link_orphans'), 'issues.risk_entity_id')).toBe('/registers/issues');
    expect(alertRuleTargetHref(rule('link_empty'), 'invoices.advance_id')).toBe('/registers/invoices');
    expect(alertRuleTargetHref(rule('link_conflict'), 'invoices.procurement_record_id')).toBe('/registers/invoices');
  });

  it('links region and KPI firings to the page the rule notifies to, preferring the rule link', () => {
    expect(alertRuleTargetHref(rule('weekly_status_missing'), '3')).toBe('/status-updates');
    expect(alertRuleTargetHref(rule('weekly_status_missing', {}, '/project-status'), '3')).toBe('/project-status');
    expect(alertRuleTargetHref(rule('region_progress_drop'), '3')).toBe('/dashboard');
    expect(alertRuleTargetHref(rule('kpi_threshold', { kpi: 'sla_breach' }), 'sla_breach')).toBe('/dashboard');
  });

  it('links party and stock firings to their report page', () => {
    expect(alertRuleTargetHref(rule('sla_breach'), REC)).toBe('/reports/contractors');
    expect(alertRuleTargetHref(rule('contractor_rejection_spike'), REC)).toBe('/registers/contractors');
    expect(alertRuleTargetHref(rule('stock_below_reorder'), REC)).toBe('/warehouse');
  });

  it('links nothing when the target does not resolve: a record kind without a register, a stray uuid, or free text', () => {
    expect(alertRuleTargetHref(rule('record_idle', {}), REC)).toBeNull();
    expect(alertRuleTargetHref(rule('kpi_threshold'), REC)).toBeNull();
    expect(alertRuleTargetHref(rule('weekly_status_missing'), 'north')).toBeNull();
    expect(alertRuleTargetHref(rule('stuck_site'), 'not-a-uuid')).toBeNull();
  });
});
