import type { DbService } from '../db/db.service';

/**
 * Report2 A2 (migration 8040): the one gate every background loop asks before a scheduled pass, and the canonical list of
 * registry codes. A code is the job_runs name of the pass, so the registry row, the run history and the audit context agree.
 * The Settings door is the existing job_registry panel (Logs > Job runs): switch with a reason, version and audit
 * (admin_save_job_registry, migration 1097). A missing row or a failed read means ON: a registry problem must never
 * silently stop a safety loop (security alerts, backup check, data-reset cool-off). Direct calls (tests, the audited
 * run-now door, a request-path notice) are not gated; only the timers are.
 * Not listed, on purpose: the in-process cache refreshes (ops limits, file limits, job hours) - they must run in the api
 * role too and only re-read settings; and request-triggered work (zip/master exports, import chunks), which runs under
 * the requester's own context in whichever process took the request.
 */
export const JOB_REGISTRY_CODES = [
  'daily', 'notification_policy', 'daily_digest', 'weekly_digest', 'approval_digest', 'sla_escalation', 'contractor_alerts',
  'dashboard_snapshot', 'calendar_year_reset', 'alert_rules', 'link_triggers', 'module_no_grants', 'expiry_radar',
  'template_change_notice', 'automation_flows', 'security_alerts', 'backup_check', 'historical_waiver_expire', 'daily_plan', 'log_purge',
  'integrity_chain', 'storage_purge', 'malware_rescan', 'mail_send', 'web_push', 'outbound_send', 'document_text_index',
  'document_ocr', 'import_batch_resume', 'export_schedules', 'weather_refresh', 'data_reset_cooloff', 'ai_retention', 'ai_ask_memory', 'pmo_report_schedules',
  'ai_semantic_ingest_documents', 'ai_semantic_ingest_messages', 'ai_semantic_ingest_mail', 'ai_semantic_ingest_calendar', 'ai_semantic_ingest_dashboards', 'ai_semantic_tombstones', 'ai_visual_retention',
] as const;
export type JobRegistryCode = (typeof JOB_REGISTRY_CODES)[number];

/** True unless an admin switched this loop off in job_registry. Never throws. */
export async function jobEnabled(db: DbService, code: JobRegistryCode): Promise<boolean> {
  try {
    const r = await db.client.$queryRaw<{ on: boolean }[]>`SELECT job_enabled(${code}) AS "on"`;
    return r[0]?.on !== false;
  } catch {
    return true;
  }
}

/** Runs one scheduled pass when the registry allows it; a switched-off loop writes no run row and does no work. */
export async function gated(db: DbService, code: JobRegistryCode, pass: () => Promise<unknown>): Promise<void> {
  if (await jobEnabled(db, code)) await pass();
}
