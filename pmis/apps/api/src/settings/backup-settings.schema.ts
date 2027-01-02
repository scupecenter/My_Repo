import { z } from "zod";

const runSchema = z.object({
  name: z.string(),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  outcome: z.enum(["ok", "failed", "running", "skipped"]),
  error: z.string().nullable(),
}).strict();

/**
 * GET /settings/backup response. Read-only status of the screen backups:
 * the pg_dump destination, the pgBackRest point-in-time backup and the
 * restic stored-files backup are prepared, activated and scheduled only in
 * Settings > Backup and run by the one API scheduler. The schedule,
 * retention and objectives below are read from those screen settings.
 * No key material of any kind is ever returned.
 */
export const backupSettingsResponseSchema = z
  .object({
    version: z.number().int(),
    drive: z.object({
      enabled: z.boolean(),
      keep_copies: z.number().int(),
      updated_at: z.string().nullable(),
      updated_by: z
        .object({ id: z.string(), display_name: z.string(), employee_id: z.string().nullable() })
        .nullable(),
    }),
    base: z.object({
      schedule: z.array(
        z.object({
          name: z.string(),
          when: z.string(),
          run: z.string(),
          optional: z.boolean(),
          source: z.literal("settings"),
        }),
      ),
      retention_full: z.object({
        daily: z.number().int(),
        weekly: z.number().int(),
        monthly: z.number().int(),
        source: z.literal("settings"),
      }),
      objectives: z.object({
        rpo_minutes: z.number().int(),
        rto_hours: z.number().int(),
        wal_archive_minutes: z.number().int(),
        source: z.literal("settings"),
      }),
      last_success: z
        .object({
          at: z.string(),
          mode: z.string(),
          type: z.string(),
          repos: z.string(),
          source: z.enum(["pitr", "settings"]),
        })
        .nullable(),
      last_job: runSchema.nullable(),
      within_24h: z.boolean(),
    }),
    drive_copy: z.object({
      last_job: runSchema.nullable(),
      last_log_at: z.string().nullable(),
      ever_succeeded: z.boolean(),
      provisioning: z.enum(["never_run", "configured", "last_run_failed"]),
      required: z.array(z.object({ code: z.string(), screen: z.string(),
        label_en: z.string(), label_ar: z.string() }).strict()),
    }),
    alerts: z.object({
      missing_window_hours: z.number().int(),
      missing_rule: z.string(),
      late_rule: z.string(),
      check_every_hours: z.number().int(),
    }),
  })
  .strict();

export type BackupSettingsResponse = z.infer<typeof backupSettingsResponseSchema>;
