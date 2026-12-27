import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import {
  backupSettingsResponseSchema,
  type BackupSettingsResponse,
} from "./backup-settings.schema";

interface GroupJson {
  group: string;
  items: Record<string, unknown>[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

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
  source: "infra" | "settings";
  mode: string;
  type: string;
  repos: string;
}

/**
 * Settings > Data > Backup (settings-completeness audit P14, gap 12): the read-only status of the base backup
 * (pgBackRest) and its optional Drive copy. It only reads what already exists:
 * - the Drive settings from system_values_json('backup') (migration 8860; off by default, 7 copies kept);
 * - the last successful backup from backup_last_success() (migration 12422), the one source the page,
 *   the sales-readiness status and the backup_missing alert share: the newest of the server scripts'
 *   backup_ok System Log row and a successful Settings activation run, named by its source. (The
 *   data-reset precondition alone stays on the server row, which the API role cannot forge, 0153.)
 * - the last runs of db_basebackup and db_drive_upload from log_job_runs_read, and the last System Log row
 *   with source backup_drive.
 * It never runs a backup, never raises an alert and never reads or names the server environment:
 * destination, schedule, retention, sealed secret, activation and delete all live on the Backup
 * activation screen. Reads need admin.settings view.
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

    const g = await this.door.queryRows<{ j: GroupJson }[]>`SELECT system_values_json('backup') AS j`;
    const items = g[0]!.j.items;
    const value = (key: string) => items.find((i) => i.key === key)?.value;
    const drive = {
      enabled: value("backup.drive_upload_enabled") === true,
      keep_copies:
        typeof value("backup.drive_keep_copies") === "number"
          ? (value("backup.drive_keep_copies") as number)
          : 7,
      updated_at: g[0]!.j.updated_at,
      updated_by: await this.updatedBy(g[0]!.j.updated_by),
    };

    const ok = await this.door.queryRows<{ j: SuccessJson | null }[]>`SELECT backup_last_success() AS j`;
    const last = ok[0]?.j ?? null;
    const lastAt = last ? new Date(last.at) : null;
    const baseJobs = await this.door.queryRows<JobRow[]>`SELECT j.id::text AS id, j.name, j.started_at, j.finished_at, j.outcome::text AS outcome, j.error
      FROM log_job_runs_read('{"name": "db_basebackup"}'::jsonb, 2) j ORDER BY j.started_at DESC, j.id DESC LIMIT 1`;
    const driveJobs = await this.door.queryRows<JobRow[]>`SELECT j.id::text AS id, j.name, j.started_at, j.finished_at, j.outcome::text AS outcome, j.error
      FROM log_job_runs_read('{"name": "db_drive_upload"}'::jsonb, 2) j ORDER BY j.started_at DESC, j.id DESC LIMIT 1`;
    const driveLog = await this.door.queryRows<{ at: Date }[]>`SELECT l.at FROM system_log l
      WHERE l.source = 'backup_drive' ORDER BY l.at DESC, l.id DESC LIMIT 1`;
    const ever = await this.door.queryRows<{ ok: boolean }[]>`SELECT EXISTS (
      SELECT 1 FROM log_job_runs_read('{"name": "db_drive_upload"}'::jsonb, 50) j WHERE j.outcome::text = 'ok') AS ok`;

    const lastJob = this.run(baseJobs[0]);
    const driveJob = this.run(driveJobs[0]);
    const everSucceeded = ever[0]?.ok === true;
    const provisioning =
      everSucceeded ? "configured" : driveJob?.outcome === "failed" ? "last_run_failed" : "never_run";

    return parse(
      backupSettingsResponseSchema,
      {
        version: g[0]!.j.version,
        drive,
        base: {
          schedule: [
            { name: "sham-db-basebackup", when: "Daily 02:00", run: "db-backup.sh full", optional: false, source: "infra" },
            { name: "sham-db-basebackup-weekly", when: "Sunday 02:10", run: "db-backup.sh weekly", optional: true, source: "infra" },
            { name: "sham-db-basebackup-monthly", when: "Day 1 of the month 02:20", run: "db-backup.sh monthly", optional: true, source: "infra" },
            { name: "sham-db-dump", when: "Daily 03:00", run: "db-dump.sh (restic)", optional: true, source: "infra" },
            { name: "sham-db-check", when: "Every 15 minutes", run: "db-backup-check.sh", optional: false, source: "infra" },
          ],
          retention_full: { daily: 14, weekly: 8, monthly: 12, source: "infra" },
          objectives: { rpo_minutes: 15, rto_hours: 4, wal_archive_minutes: 5, source: "infra" },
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
          last_log_at: driveLog[0] ? driveLog[0].at.toISOString() : null,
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
