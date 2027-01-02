import { z } from 'zod';

/**
 * INT-EXEC-AUDITOR: the integration execution auditor settings
 * (integrations.auditor, migration 202701021300). Pure rules only; the
 * database door integration_auditor_cfg() resolves the same defaults and
 * ranges, so the API validation, the Settings screen and the scan agree.
 * Every limit here is a technical protection value set from Settings -
 * there is no cap on users, sites or records anywhere in the auditor:
 * scans read in bounded batches (batch_size) per rule.
 */
export const AUDITOR_RULES = [
  'stuck_run', 'failed_runs', 'dead_deliveries', 'stuck_deliveries',
  'outbox_backlog', 'open_conflicts', 'inbound_dead', 'inbound_rejected',
  'circuit_open', 'credential_expiry', 'link_no_success',
] as const;
export type AuditorRule = (typeof AUDITOR_RULES)[number];

export const AUDITOR_SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;
export type AuditorSeverity = (typeof AUDITOR_SEVERITIES)[number];

export function severityRank(severity: string): number {
  const i = (AUDITOR_SEVERITIES as readonly string[]).indexOf(severity);
  return i < 0 ? 2 : i;
}

const intIn = (min: number, max: number) => z.number().int().min(min).max(max);

export const auditorSettingsSchema = z.object({
  version: intIn(1, 1000000).optional(),
  enabled: z.boolean(),
  interval_minutes: intIn(1, 1440),
  batch_size: intIn(10, 5000),
  notify_admins: z.boolean(),
  notify_min_severity: z.enum(AUDITOR_SEVERITIES),
  auto_resolve: z.boolean(),
  retention_days: intIn(7, 3650),
  rules: z.object({
    stuck_run: z.boolean(),
    failed_runs: z.boolean(),
    dead_deliveries: z.boolean(),
    stuck_deliveries: z.boolean(),
    outbox_backlog: z.boolean(),
    open_conflicts: z.boolean(),
    inbound_dead: z.boolean(),
    inbound_rejected: z.boolean(),
    circuit_open: z.boolean(),
    credential_expiry: z.boolean(),
    link_no_success: z.boolean(),
  }).strict(),
  thresholds: z.object({
    stuck_run_minutes: intIn(5, 10080),
    queued_run_minutes: intIn(5, 10080),
    failed_run_count: intIn(1, 100000),
    failed_run_window_hours: intIn(1, 8760),
    dead_delivery_count: intIn(1, 100000),
    dead_window_hours: intIn(1, 8760),
    stuck_delivery_minutes: intIn(5, 10080),
    outbox_oldest_minutes: intIn(5, 10080),
    outbox_backlog_count: intIn(1, 10000000),
    conflict_age_hours: intIn(1, 8760),
    inbound_dead_count: intIn(1, 100000),
    inbound_rejected_count: intIn(1, 100000),
    inbound_window_hours: intIn(1, 8760),
    credential_expiry_days: intIn(1, 365),
    link_no_success_hours: intIn(1, 8760),
  }).strict(),
  // Optional advisory AI layer (Gemini ruling): separate switch, off by
  // default; can_execute=false hard and HITL mandatory are constants of
  // the layer, never settings, so they are not fields here.
  ai: z.object({
    enabled: z.boolean(),
    max_findings: intIn(1, 500),
    max_advice_chars: intIn(200, 20000),
    language: z.enum(['auto', 'ar', 'en']),
  }).strict(),
}).strict();

export type AuditorSettings = z.infer<typeof auditorSettingsSchema>;

/** The shipped defaults: the restore-defaults value of the Settings screen. */
export function auditorDefaultSettings(): AuditorSettings {
  return {
    version: 1,
    enabled: true,
    interval_minutes: 15,
    batch_size: 200,
    notify_admins: true,
    notify_min_severity: 'high',
    auto_resolve: true,
    retention_days: 180,
    rules: {
      stuck_run: true, failed_runs: true, dead_deliveries: true,
      stuck_deliveries: true, outbox_backlog: true, open_conflicts: true,
      inbound_dead: true, inbound_rejected: true, circuit_open: true,
      credential_expiry: true, link_no_success: true,
    },
    thresholds: {
      stuck_run_minutes: 120, queued_run_minutes: 240, failed_run_count: 3,
      failed_run_window_hours: 24, dead_delivery_count: 1, dead_window_hours: 24,
      stuck_delivery_minutes: 180, outbox_oldest_minutes: 120,
      outbox_backlog_count: 1000, conflict_age_hours: 72, inbound_dead_count: 1,
      inbound_rejected_count: 20, inbound_window_hours: 24,
      credential_expiry_days: 14, link_no_success_hours: 48,
    },
    ai: { enabled: false, max_findings: 50, max_advice_chars: 4000, language: 'auto' },
  };
}

/** Merge a stored document over the defaults, dropping anything unknown. */
export function auditorSettings(raw: unknown): AuditorSettings {
  const d = auditorDefaultSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
  const v = raw as Record<string, unknown>;
  const rules = (v.rules && typeof v.rules === 'object' && !Array.isArray(v.rules))
    ? v.rules as Record<string, unknown> : {};
  const thresholds = (v.thresholds && typeof v.thresholds === 'object' && !Array.isArray(v.thresholds))
    ? v.thresholds as Record<string, unknown> : {};
  const ai = (v.ai && typeof v.ai === 'object' && !Array.isArray(v.ai))
    ? v.ai as Record<string, unknown> : {};
  const merged: AuditorSettings = {
    ...d,
    ...(typeof v.version === 'number' ? { version: v.version } : {}),
    ...(typeof v.enabled === 'boolean' ? { enabled: v.enabled } : {}),
    ...(typeof v.interval_minutes === 'number' ? { interval_minutes: v.interval_minutes } : {}),
    ...(typeof v.batch_size === 'number' ? { batch_size: v.batch_size } : {}),
    ...(typeof v.notify_admins === 'boolean' ? { notify_admins: v.notify_admins } : {}),
    ...(typeof v.notify_min_severity === 'string'
      && (AUDITOR_SEVERITIES as readonly string[]).includes(v.notify_min_severity)
      ? { notify_min_severity: v.notify_min_severity as AuditorSeverity } : {}),
    ...(typeof v.auto_resolve === 'boolean' ? { auto_resolve: v.auto_resolve } : {}),
    ...(typeof v.retention_days === 'number' ? { retention_days: v.retention_days } : {}),
    rules: { ...d.rules },
    thresholds: { ...d.thresholds },
    ai: {
      enabled: typeof ai.enabled === 'boolean' ? ai.enabled : d.ai.enabled,
      max_findings: typeof ai.max_findings === 'number' ? ai.max_findings : d.ai.max_findings,
      max_advice_chars: typeof ai.max_advice_chars === 'number' ? ai.max_advice_chars : d.ai.max_advice_chars,
      language: ai.language === 'ar' || ai.language === 'en' ? ai.language : 'auto',
    },
  };
  for (const rule of AUDITOR_RULES) {
    if (typeof rules[rule] === 'boolean') merged.rules[rule] = rules[rule] as boolean;
  }
  for (const key of Object.keys(d.thresholds) as (keyof AuditorSettings['thresholds'])[]) {
    if (typeof thresholds[key] === 'number') merged.thresholds[key] = thresholds[key] as number;
  }
  const parsed = auditorSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : d;
}
