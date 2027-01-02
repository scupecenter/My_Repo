import type { AlertRule } from '@/api/types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_REF = /^([a-z0-9_]+)\.([a-z0-9_]+)$/;
const DLP_TARGET = /^([0-9a-f-]{36}):([A-Za-z0-9]+)$/;

/** The registers whose firing target is a register record id (0342/0408/0700/1086). */
const RECORD_KINDS: Record<string, string | null> = {
  record_idle: null, // register_key from the rule params
  date_approaching: null,
  result_failed: null,
  advance_unsettled: 'financial_advances',
  invoice_due_soon: 'invoices',
};

/**
 * AT-02 (deep review 2026-12-05): one firing target of `alert_rule_fires` → the in-app page that holds it, or null when the target
 * names nothing linkable. The target's meaning depends on the rule kind (alert_rules_run writes it): a register record id for the
 * record kinds, a site id for stuck_site, `<site uuid>:<task code>` for dlp_ending, a region id for the region kinds, a KPI code for
 * kpi_threshold, an external party id for the party kinds, a warehouse item id for stock_below_reorder, and `<register>.<field>` for
 * the three link-health kinds. A firing target is a `register_records.id` (not an entity_id): the record drawer resolves by that id
 * (registers.service rowFor), so record links open the record. Where the target is only a page-level subject (region, KPI, party,
 * item), the link is the page the rule itself would notify to (`coalesce(rule.link, <migration default>)`, the same link the
 * notification carries) — never an invented deep link. This is the rule-side half of ML-07: a job run's detail names the fired rule
 * ids (rule_id / rule_code, as in AlertRuleRun); this page shows, per rule, the firings themselves.
 */
export function alertRuleTargetHref(
  rule: Pick<AlertRule, 'kind' | 'params' | 'link'>,
  target: string,
): string | null {
  const linkRef = LINK_REF.exec(target);
  if (linkRef) return `/registers/${linkRef[1]}`;
  const dlp = DLP_TARGET.exec(target);
  if (dlp && rule.kind === 'dlp_ending') return `/sites/${dlp[1]}?tq=${encodeURIComponent(dlp[2]!)}`;
  if (UUID.test(target)) {
    if (rule.kind in RECORD_KINDS) {
      const key = RECORD_KINDS[rule.kind] ?? String(rule.params.register_key ?? '');
      return key ? `/registers/${key}?record=${target}` : null;
    }
    if (rule.kind === 'stuck_site') return `/sites/${target}`;
    if (rule.kind === 'task_overdue') return `/tasks/${target}`;
    if (rule.kind === 'sla_breach') return rule.link ?? '/reports/contractors';
    if (rule.kind === 'contractor_rejection_spike') return rule.link ?? '/registers/contractors';
    if (rule.kind === 'stock_below_reorder') return rule.link ?? '/warehouse';
    return null;
  }
  if (/^[0-9]+$/.test(target)) {
    if (rule.kind === 'weekly_status_missing') return rule.link ?? '/status-updates';
    if (rule.kind === 'region_progress_drop') return rule.link ?? '/dashboard';
    return null;
  }
  if (rule.kind === 'kpi_threshold') return rule.link ?? '/dashboard';
  return null;
}
