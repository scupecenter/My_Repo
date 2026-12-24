/**
 * Silent-failure detection (99962): pure classification shared by the tower
 * read model and mirrored by silent_failure_scan() in the database, which owns
 * alerting/audit. A subject that never produced a heartbeat/success is
 * 'unknown', never 'stale': a fresh install must not alert on loops that have
 * simply not run yet. Daily/weekly loops are judged by success only, never by
 * the minutes-scale heartbeat threshold.
 */
import type { TowerSettings } from './engine-adapters';

export type SilentKind = 'job_heartbeat' | 'job_success' | 'connector_seen' | 'automation_success';
export type Freshness = 'fresh' | 'stale' | 'unknown' | 'disabled';

export interface JobSubject {
  code: string;
  is_active: boolean;
  cadence: string;
  last_heartbeat: string | null;
  last_success: string | null;
  last_outcome: string | null;
}

const AUTOMATION_CODES = new Set(['automation_flows', 'alert_rules', 'link_triggers', 'automation_event_bus']);

export function classifyJob(job: JobSubject, settings: TowerSettings, now: Date): {
  heartbeat: Freshness; success: Freshness; alerts: SilentKind[];
} {
  if (!job.is_active || !settings.enabled || !settings.silent_enabled) {
    return { heartbeat: 'disabled', success: 'disabled', alerts: [] };
  }
  const alerts: SilentKind[] = [];
  let heartbeat: Freshness = 'unknown';
  if (job.last_heartbeat) {
    const ageMin = (now.getTime() - Date.parse(job.last_heartbeat)) / 60_000;
    heartbeat = ageMin <= settings.heartbeat_stale_minutes ? 'fresh' : 'stale';
    if (heartbeat === 'stale' && job.cadence !== 'daily' && job.cadence !== 'weekly') alerts.push('job_heartbeat');
  }
  let success: Freshness = 'unknown';
  if (job.last_success) {
    const ageH = (now.getTime() - Date.parse(job.last_success)) / 3_600_000;
    success = ageH <= settings.success_stale_hours ? 'fresh' : 'stale';
    if (success === 'stale') alerts.push(AUTOMATION_CODES.has(job.code) ? 'automation_success' : 'job_success');
  }
  return { heartbeat, success, alerts };
}

export function classifyConnector(lastSeenAt: string | null, settings: TowerSettings, now: Date): Freshness {
  if (!settings.enabled || !settings.silent_enabled) return 'disabled';
  if (!lastSeenAt) return 'unknown';
  const ageH = (now.getTime() - Date.parse(lastSeenAt)) / 3_600_000;
  return ageH <= settings.connector_stale_hours ? 'fresh' : 'stale';
}

/** Re-notify at most once per repeat window; the first alert always notifies. */
export function shouldNotify(lastNotifiedAt: string | null, settings: TowerSettings, now: Date): boolean {
  if (!settings.notify_admins) return false;
  if (!lastNotifiedAt) return true;
  return now.getTime() - Date.parse(lastNotifiedAt) >= settings.alert_repeat_hours * 3_600_000;
}

export function healthWord(settings: TowerSettings, openAlerts: number): 'ok' | 'degraded' | 'disabled' {
  if (!settings.enabled) return 'disabled';
  return openAlerts > 0 ? 'degraded' : 'ok';
}
