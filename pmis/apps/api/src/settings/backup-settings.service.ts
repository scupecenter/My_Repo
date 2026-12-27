import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import {
  backupSettingsResponseSchema,
  type BackupSettingsResponse,
} from "./backup-settings.schema";

interface JobRow {
  id: string;
  name: string;
  started_at: Date;
  finished_at: Date | null;
  outcome: string;
  error: string | null;
}

interface SuccessJson {
  at: string;
  source: "pitr" | "settings";
  mode: string;
  type: string;
  repos: string;
}

/**
 * Settings > Data > Backup: the read-only status of the screen backups
 * (pg_dump destination, pgBackRest point-in-time and restic stored files).
 * It only reads what the screen saved:
 * - the activation settings from backup_activation_json() (destination,
 *   schedule hour,
 *   which copies are enabled, retention), so the status can never disagree
 *   with what the one API scheduler will run;
 * - the last successful backup from backup_last_success(), the one source
 *   the page, the sales-readiness status and the backup_missing alert share.
 * It never runs a backup and never raises an alert. Reads need
 * admin.settings view.
 */
@Injectable()
export class BackupSettingsService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
  ) {}

  private async updatedBy(id: string | null) {
    if (!id) return null;
    const u = await this.door.queryRows<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${id}::uuid`;
    return {
      id,
      display_name: u[0]?.display_name ?? "",
      employee_id: u[0]?.employee_id?.trim() ?? null,
    };
  }

  private run(r: JobRow | undefined) {
    if (!r) return null;
    const outcome = ["ok", "failed", "running", "skipped"].includes(r.outcome) ? r.outcome : "failed";
    return {
      name: r.name,
      started_at: r.started_at.toISOString(),
      finished_at: r.finished_at ? r.finished_at.toISOString() : null,
      outcome: outcome as "ok" | "failed" | "running" | "skipped",
      error: r.error,
    };
  }

  /** GET /settings/backup */
  async get(): Promise<BackupSettingsResponse> {
    await this.access.requireAdmin("admin.settings", "view");

    const act = await this.door.queryRows<{ j: {
      enabled: boolean; destination: string; schedule_hour: number; retention_copies: number;
      endpoint: string; access_key: string; has_secret: boolean;
      version: number; updated_at: string | null; updated_by: string | null;
      last_run: { at?: string; ok?: boolean; destination?: string; error?: string } | null;
      pitr_enabled: boolean; pitr_weekly_repo: string; pitr_monthly_repo: string;
      files_enabled: boolean;
    } }[]>`SELECT backup_activation_json() AS j`;
    const a = act[0]!.j;
    // Drive is one destination of the screen activation, nothing else: the
    // former system-values switch and its upload script are retired, so the
    // status below can never disagree with what the scheduler will run.
    const driveOn = a.enabled && a.destination === "drive";
    const drive = {
      enabled: driveOn,
      keep_copies: a.retention_copies,
      updated_at: a.updated_at,
      updated_by: await this.updatedBy(a.updated_by),
    };
    const hour = `${String(a.schedule_hour).padStart(2, "0")}:00`;
    const ok = await this.door.queryRows<{ j: SuccessJson | null }[]>`SELECT backup_last_success() AS j`;
    const last = ok[0]?.j ?? null;
    const lastAt = last ? new Date(last.at) : null;
    const baseJobs = await this.door.queryRows<JobRow[]>`SELECT j.id::text AS id, j.name, j.started_at, j.finished_at, j.outcome::text AS outcome, j.error
      FROM log_job_runs_read('{"name": "db_basebackup"}'::jsonb, 2) j ORDER BY j.started_at DESC, j.id DESC LIMIT 1`;
    const driveRun = a.last_run && a.last_run.destination === "drive" && a.last_run.at ? a.last_run : null;
    const driveJob = driveRun ? {
      name: "settings-backup",
      started_at: driveRun.at!,
      finished_at: driveRun.at!,
      outcome: (driveRun.ok === true ? "ok" : "failed") as "ok" | "failed",
      error: driveRun.ok === true ? null : (driveRun.error ?? "Drive backup failed."),
    } : null;
    const everSucceeded = driveRun?.ok === true;
    const provisioning = driveOn && a.endpoint && a.access_key && a.has_secret
      ? (driveJob?.outcome === "failed" ? "last_run_failed" : "configured")
      : "never_run";

    const lastJob = this.run(baseJobs[0]);

    return parse(
      backupSettingsResponseSchema,
      {
        version: a.version,
        drive,
        base: {
          schedule: [
            ...(a.enabled ? [{ name: "db-dump", when: `Daily ${hour}`, run: "pg_dump to the screen destination", optional: false, source: "settings" as const }] : []),
            ...(a.pitr_enabled ? [{ name: "db-basebackup", when: `Daily ${hour}`, run: "pgBackRest full backup", optional: false, source: "settings" as const }] : []),
            ...(a.pitr_enabled && a.pitr_weekly_repo ? [{ name: "db-basebackup-weekly", when: `Sunday ${hour}`, run: "pgBackRest weekly copy", optional: true, source: "settings" as const }] : []),
            ...(a.pitr_enabled && a.pitr_monthly_repo ? [{ name: "db-basebackup-monthly", when: `Day 1 of the month ${hour}`, run: "pgBackRest monthly copy", optional: true, source: "settings" as const }] : []),
            ...(a.files_enabled ? [{ name: "files-backup", when: `Daily ${hour}`, run: "restic stored-files snapshot", optional: false, source: "settings" as const }] : []),
            ...(a.pitr_enabled ? [{ name: "db-check", when: "Every 15 minutes", run: "WAL archive and backup age check", optional: false, source: "settings" as const }] : []),
          ],
          retention_full: { daily: a.retention_copies, weekly: 8, monthly: 12, source: "settings" as const },
          objectives: { rpo_minutes: 15, rto_hours: 4, wal_archive_minutes: 5, source: "settings" as const },
          last_success: last && lastAt
            ? {
                at: lastAt.toISOString(),
                mode: last.mode ?? "",
                type: last.type ?? "",
                repos: last.repos ?? "",
                source: last.source,
              }
            : null,
          last_job: lastJob,
          within_24h: lastAt ? lastAt.getTime() > Date.now() - 24 * 3600 * 1000 : false,
        },
        drive_copy: {
          last_job: driveJob,
          last_log_at: driveRun?.at ?? null,
          ever_succeeded: everSucceeded,
          provisioning,
          required: [
            { code: "folder", screen: "Settings > Backup > Activation: Drive folder id",
              label_en: "Drive folder id (entered on screen)", label_ar: "معرّف مجلد Drive (يُدخل من الشاشة)" },
            { code: "sa_key", screen: "Settings > Backup > Activation: service account email + sealed private key",
              label_en: "Service account email and sealed private key (entered on screen)",
              label_ar: "بريد حساب الخدمة والمفتاح الخاص المختوم (يُدخلان من الشاشة)" },
            { code: "schedule", screen: "Settings > Backup > Activation: schedule hour, retention, enable/delete",
              label_en: "Schedule, retention, activation and delete (on screen)",
              label_ar: "الجدولة والاحتفاظ والتفعيل والحذف (من الشاشة)" },
          ],
        },
        alerts: {
          missing_window_hours: 24,
          missing_rule: "backup_missing",
          late_rule: "backup_late",
          check_every_hours: 6,
        },
      },
    );
  }
}
