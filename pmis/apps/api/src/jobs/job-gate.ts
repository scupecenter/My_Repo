import type { DbService } from '../db/db.service';

/**
 * Report2 A2 (migration 8040): the one gate every background loop asks before a scheduled pass, and the canonical list of
 * registry codes. A code is the job_runs name of the pass, so the registry row, the run history and the audit context agree.
 * The Settings door is the existing job_registry panel (Logs > Job runs): switch with a reason, version and audit
 * (admin_save_job_registry, migration 1097). For a loop seeded ON, a missing row or a failed read means ON: a registry
 * problem must never silently stop a safety loop (security alerts, backup check, data-reset cool-off). A loop seeded OFF
 * is the opposite — its seed is a declared activation lock (sales_readiness, migration 9968: wiring complete, activation
 * is the separate admin decision) — so for those codes the gate fails closed: a missing row or a failed read means OFF,
 * and only an explicit registry row switched on by an admin runs the pass. Direct calls (tests, the audited run-now
 * door, a request-path notice) are not gated; only the timers are.
 * Not listed, on purpose: the in-process cache refreshes (ops limits, file limits, job hours) - they must run in the api
 * role too and only re-read settings; and request-triggered work (zip/master exports, import chunks), which runs under
 * the requester's own context in whichever process took the request.
 */
export const JOB_REGISTRY_CODES = [
  'daily', 'notification_policy', 'daily_digest', 'weekly_digest', 'approval_digest', 'sla_escalation', 'contractor_alerts',
  'dashboard_snapshot', 'calendar_year_reset', 'alert_rules', 'link_triggers', 'module_no_grants', 'expiry_radar',
  'template_change_notice', 'automation_flows', 'sales_readiness', 'security_alerts', 'backup_check', 'historical_waiver_expire', 'daily_plan', 'log_purge',
  'client_setup_overdue',
  'integrity_chain', 'storage_purge', 'malware_rescan', 'mail_send', 'web_push', 'outbound_send', 'document_text_index',
  'document_ocr', 'import_batch_resume', 'export_schedules', 'weather_refresh', 'data_reset_cooloff', 'ai_retention', 'pmo_ticks', 'ai_ask_memory', 'pmo_report_schedules',
  'task_due', 'ext_sync', 'jira_sync', 'approval_escalation', 'zoom_sync',
  'ai_semantic_ingest_documents', 'ai_semantic_ingest_messages', 'ai_semantic_ingest_mail', 'ai_semantic_ingest_calendar', 'ai_semantic_ingest_dashboards', 'ai_semantic_tombstones', 'ai_visual_retention', 'steering_committee',
  'task_due', 'ext_sync', 'jira_sync', 'approval_escalation',
  'ai_semantic_ingest_documents', 'ai_semantic_ingest_messages', 'ai_semantic_ingest_mail', 'ai_semantic_ingest_calendar', 'ai_semantic_ingest_dashboards', 'ai_semantic_tombstones', 'ai_visual_retention', 'ai48_triggers', 'steering_committee',
] as const;
export type JobRegistryCode = (typeof JOB_REGISTRY_CODES)[number];

/** Codes seeded OFF in job_registry: the seed is an activation lock, so the gate fails closed for them. */
const SEEDED_OFF_CODES: ReadonlySet<JobRegistryCode> = new Set(['sales_readiness', 'ext_sync', 'jira_sync', 'approval_escalation']);

/**
 * True when the registry allows this loop. Seeded-ON codes fail open (a missing row or a read error never stops a
 * safety loop); seeded-OFF codes fail closed (only an explicit on row runs them). Never throws.
 */
export async function jobEnabled(db: DbService, code: JobRegistryCode): Promise<boolean> {
  const failClosed = SEEDED_OFF_CODES.has(code);
  try {
    const r = await db.client.$queryRaw<{ on: boolean | null }[]>`SELECT job_enabled(${code}) AS "on"`;
    const on = r[0]?.on;
    if (typeof on === 'boolean') return on;
    return !failClosed;
  } catch {
    return !failClosed;
  }
}

/** Runs one scheduled pass when the registry allows it; a switched-off loop writes no run row and does no work. */
export async function gated(db: DbService, code: JobRegistryCode, pass: () => Promise<unknown>): Promise<void> {
  if (await jobEnabled(db, code)) await pass();
}
