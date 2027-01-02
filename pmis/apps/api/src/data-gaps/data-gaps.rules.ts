import { z } from 'zod';

/** The ten domains and seven rule types of the data_gaps engine (migration 202701021245). */
export const DATA_GAP_DOMAINS = [
  'sites', 'task_instances', 'register_records', 'register_links', 'document_slots',
  'document_files', 'site_gate_state', 'approvals', 'users', 'assignments',
] as const;
export const DATA_GAP_RULE_TYPES = [
  'required_missing', 'stale', 'inconsistent', 'orphan_link', 'expired', 'unassigned', 'overdue',
] as const;
export const DATA_GAP_STATUSES = ['open', 'acknowledged', 'snoozed', 'resolved', 'waived'] as const;
export const DATA_GAP_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export const DATA_GAP_ACTIONS = ['acknowledge', 'snooze', 'waive', 'resolve', 'reopen', 'assign'] as const;

const reason = z.string().trim().min(3).max(1000);
const positiveInt = z.number().int().min(1);

export const dataGapsSettingsBody = z.object({
  enabled: z.boolean(),
  scheduled_scans: z.boolean(),
  event_scans: z.boolean(),
  scan_interval_hours: positiveInt,
  notify_assignee: z.boolean(),
  notify_on_sla_breach: z.boolean(),
  default_sla_hours: positiveInt,
  waiver_max_days: positiveInt,
  snooze_max_days: positiveInt,
  default_assignee_id: z.string().uuid().nullable(),
  domains: z.array(z.enum(DATA_GAP_DOMAINS)),
  rule_types: z.array(z.enum(DATA_GAP_RULE_TYPES)),
  reason,
}).strict();

export const dataGapRuleBody = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_-]{1,79}$/),
  domain: z.enum(DATA_GAP_DOMAINS),
  rule_type: z.enum(DATA_GAP_RULE_TYPES),
  field_code: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/).nullable().optional(),
  title_en: z.string().trim().min(2).max(200),
  title_ar: z.string().trim().max(200).nullable().optional(),
  severity: z.enum(DATA_GAP_SEVERITIES),
  sla_hours: positiveInt,
  params: z.object({ min_age_days: z.number().min(0).optional() }).strict().optional(),
  enabled: z.boolean(),
  reason,
}).strict();

export const dataGapActBody = z.object({
  action: z.enum(DATA_GAP_ACTIONS),
  until: z.string().datetime({ offset: true }).nullable().optional(),
  assignee_id: z.string().uuid().nullable().optional(),
  reason,
}).strict();

export const dataGapScanBody = z.object({
  trigger: z.enum(['manual', 'rescan']).optional(),
  domains: z.array(z.enum(DATA_GAP_DOMAINS)).optional(),
  entity_id: z.string().trim().min(1).max(200).nullable().optional(),
  reason,
}).strict();

/** CSV cell escaping for the streaming export (formula-injection safe). */
export function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const DATA_GAP_EXPORT_COLUMNS = [
  'id', 'rule_code', 'domain', 'rule_type', 'field_code', 'entity_type', 'entity_id',
  'site_id', 'region_id', 'severity', 'status', 'assignee_id', 'deep_link',
  'first_seen_at', 'last_seen_at', 'due_at', 'sla_breached_at', 'version',
] as const;

export function csvRow(row: Record<string, unknown>): string {
  return DATA_GAP_EXPORT_COLUMNS.map((c) => csvCell(row[c])).join(',') + '\n';
}
