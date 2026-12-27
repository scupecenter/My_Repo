import { z } from "zod";

const runSchema = z.object({
  name: z.string(),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  outcome: z.enum(["ok", "failed", "running", "skipped"]),
  error: z.string().nullable(),
}).strict();

/**
 * GET /settings/backup response (settings-completeness audit P14, gap 12). Read-only status of the base backup and its
 * optional Drive copy. Backup activation and scheduling are edited in Settings > Backup (the activation door and the
 * API scheduler); no installer or environment value activates or schedules a backup. The base-backup schedule,
 * retention and objectives below are infra-only status values shown read-only beside the screen settings.
 * The Drive copy settings themselves (backup.drive_upload_enabled, backup.drive_keep_copies) are edited in
 * Settings > Data > System values; this endpoint only reports their current values. The provisioning checklist names
 * the server environment variables and the files the admin must create — it never carries a value for them, and no
 * key material of any kind is ever returned.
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
          source: z.literal("infra"),
        }),
      ),
      retention_full: z.object({
        daily: z.number().int(),
        weekly: z.number().int(),
        monthly: z.number().int(),
        source: z.literal("infra"),
      }),
      objectives: z.object({
        rpo_minutes: z.number().int(),
        rto_hours: z.number().int(),
        wal_archive_minutes: z.number().int(),
        source: z.literal("infra"),
      }),
      last_success: z
        .object({
          at: z.string(),
          mode: z.string(),
          type: z.string(),
          repos: z.string(),
          source: z.enum(["infra", "settings"]),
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
