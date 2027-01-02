import type { DbService } from '../db/db.service';
import { Prisma } from '../generated/prisma/client';
import type { DbDoorService } from '../platform/db-door';

/**
 * Report2 A2 (migration 8040): the one gate every background loop asks before a scheduled pass, and the canonical list of
 * registry codes. A code is the job_runs name of the pass, so the registry row, the run history and the audit context agree.
 * The Settings door is the existing job_registry panel (Logs > Job runs): switch with a reason, version and audit
 * (admin_save_job_registry, migration 1097) — except the four fail-closed loops below, which since migration
 * 99984 activate only through their loop-activation screen (prerequisites, recorded test, step-up, audit;
 * the generic panel refuses to switch them on and can only switch them off). For a loop seeded ON, a missing row or a failed read means ON: a registry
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
  'integrity_chain', 'storage_purge', 'malware_rescan', 'mail_send', 'web_push', 'outbound_send', 'inbound_retry', 'document_text_index',
  'document_ocr', 'import_batch_resume', 'export_schedules', 'weather_refresh', 'data_reset_cooloff', 'ai_retention', 'pmo_ticks', 'ai_ask_memory', 'pmo_report_schedules',
  'task_due', 'ext_sync', 'jira_sync', 'erp_sync', 'approval_escalation', 'm365_files', 'notifications_retention', 'zoom_sync',
  'ai_semantic_ingest_documents', 'ai_semantic_ingest_messages', 'ai_semantic_ingest_mail', 'ai_semantic_ingest_calendar', 'ai_semantic_ingest_dashboards', 'ai_semantic_tombstones', 'ai_visual_retention', 'ai48_triggers', 'steering_committee',
  'automation_event_bus', 'automation_reliability', 'connector_maintenance', 'durable_jobs', 'absence_delegation', 'connector_self_healing', 'silent_failure_monitor', 'field_assignment_lifecycle', 'plc_governance', 'pmo_control_tower', 'asset_decommission', 'material_replenishment',
  'teams_dispatch', 'slack_dispatch', 'mobile_push', 'inbound_pull', 'om_connector', 'connector_retry', 'itsm_sync', 'mailbox_sync', 'ai_eval_scheduled',
  'integrity_chain', 'storage_purge', 'malware_rescan', 'mail_send', 'web_push', 'outbound_send', 'document_text_index',
  'document_ocr', 'import_batch_resume', 'esign_sweep', 'export_schedules', 'weather_refresh', 'data_reset_cooloff', 'ai_retention', 'pmo_ticks', 'ai_ask_memory', 'pmo_report_schedules',
  'task_due', 'ext_sync', 'jira_sync', 'approval_escalation',
  'ai_semantic_ingest_documents', 'ai_semantic_ingest_messages', 'ai_semantic_ingest_mail', 'ai_semantic_ingest_calendar', 'ai_semantic_ingest_dashboards', 'ai_semantic_tombstones', 'ai_visual_retention',
] as const;
export type JobRegistryCode = (typeof JOB_REGISTRY_CODES)[number];

/** Codes seeded OFF in job_registry: the seed is an activation lock, so the gate fails closed for them. */
const FAIL_CLOSED_LOOP_CODES = ['sales_readiness', 'ext_sync', 'jira_sync', 'approval_escalation'] as const;
const SEEDED_OFF_CODES: ReadonlySet<JobRegistryCode> = new Set([...FAIL_CLOSED_LOOP_CODES, 'automation_event_bus', 'automation_reliability', 'asset_decommission', 'inbound_pull', 'om_connector', 'connector_retry', 'itsm_sync', 'mailbox_sync', 'ai_eval_scheduled']);

/**
 * True when the registry allows this loop. Seeded-ON codes fail open (a missing row or a read error never stops a
 * safety loop); seeded-OFF codes fail closed (only an explicit on row runs them). Never throws.
 */
export async function jobEnabled(db: DbService | DbDoorService, code: JobRegistryCode): Promise<boolean> {
  const failClosed = SEEDED_OFF_CODES.has(code);
  try {
    const r = 'clientRows' in db
      ? await db.clientRows<{ on: boolean | null }>(Prisma.sql`SELECT job_enabled(${code}) AS "on"`)
      : await db.client.$queryRaw<{ on: boolean | null }[]>`SELECT job_enabled(${code}) AS "on"`;
    const on = r[0]?.on;
    if (typeof on === 'boolean') return on;
    return !failClosed;
  } catch {
    return !failClosed;
  }
}

/** Stable advisory-lock key per scheduled code (architecture item 18, single operation). */
export function singleOperationKey(code: JobRegistryCode): number {
  let h = 2166136261;
  for (const ch of `sham:single-operation:${code}`) { h ^= ch.codePointAt(0) as number; h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * Runs one scheduled pass when the registry allows it AND this process wins the single-operation
 * lock: pg_try_advisory_xact_lock(singleOperationKey(code)) held for the whole pass, so replicated
 * workers never run one code twice at once; the loser skips this tick. The pass keeps its own
 * connections/transactions (the lock transaction is not ambient). If the lock cannot be asked,
 * the pass is skipped rather than run unlocked. Returns true only when the pass ran.
 */
export async function gated(
  db: DbService | DbDoorService,
  code: JobRegistryCode,
  pass: () => Promise<unknown>,
  enabledCheck: (code: JobRegistryCode) => Promise<boolean> = (c) => jobEnabled(db, c),
): Promise<boolean> {
  // The caller may supply its signed-context check (JobsService asks
  // job_enabled inside a signed job context, migration 9506); the default
  // asks on the plain client. Either way the registry switch decides first.
  if (!(await enabledCheck(code))) return false;
  let ran = false;
  const run = async (): Promise<void> => { ran = true; await pass(); };
  try {
    if ('withAdvisoryLock' in db) {
      await db.withAdvisoryLock(singleOperationKey(code), run);
    } else {
      await db.client.$transaction(async (tx) => {
        const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(${singleOperationKey(code)}::bigint) AS ok`;
        if (!lock[0]?.ok) return;
        await run();
      }, { maxWait: 10_000, timeout: 1_800_000 });
    }
  } catch (e) {
    if (ran) throw e;
    return false;
  }
  return ran;
}
