import { useQuery } from "@tanstack/react-query";
import { api } from "./client";

/**
 * GET /settings/backup (settings-completeness audit P14, gap 12): read-only status of the base backup and its
 * optional Drive copy. Hand-written types: the contract entry in contracts/openapi.yaml and the generated
 * src/api/schema.d.ts entry are still owed (both files are over 1 MB, so they cannot be edited through the
 * API-only flow); run `npm run gen:api` after the contract lands and switch these to the generated types.
 * Nothing here is ever sent back: the page has no write action.
 */
export type BackupRun = {
  name: string;
  started_at: string;
  finished_at: string | null;
  outcome: "ok" | "failed" | "running" | "skipped";
  error: string | null;
};

export type BackupSettings = {
  version: number;
  drive: {
    enabled: boolean;
    keep_copies: number;
    updated_at: string | null;
    updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  };
  base: {
    schedule: { name: string; when: string; run: string; optional: boolean; source: "infra" }[];
    retention_full: { daily: number; weekly: number; monthly: number; source: "infra" };
    objectives: { rpo_minutes: number; rto_hours: number; wal_archive_minutes: number; source: "infra" };
    last_success: { at: string; mode: string; type: string; repos: string } | null;
    last_job: BackupRun | null;
    within_24h: boolean;
  };
  drive_copy: {
    last_job: BackupRun | null;
    last_log_at: string | null;
    ever_succeeded: boolean;
    provisioning: "never_run" | "configured" | "last_run_failed";
    required: { code: string; env: string }[];
  };
  alerts: { missing_window_hours: number; missing_rule: string; late_rule: string; check_every_hours: number };
};

export const useBackupSettings = () =>
  useQuery({ queryKey: ["backup-settings"], queryFn: () => api.get<BackupSettings>("/settings/backup") });
