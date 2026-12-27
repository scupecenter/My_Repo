import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";
import {
  backupDelete, backupObjects, backupStatus, backupSync,
  type BackupApi, type BackupActivationStatus,
} from "../../../connectmobile/src/backup";

const backupApi: BackupApi = {
  get: (path) => api.get(path),
  post: (path, body) => api.post(path, { body }),
  del: (path, body) => api.del(path, { body }),
};

/**
 * Settings > Data > Backup and Storage (settings-completeness audit P14, gap 12; migrations 12322/12422):
 * the backup status, the storage and backup activation settings (sealed secrets, test, enable/disable,
 * wipe, run now) and the scratch-database restore drill. The ten routes are in contracts/openapi.yaml
 * (0.15.12422) and the generated src/api/schema.d.ts; the hand-written types below mirror them.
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
    schedule: { name: string; when: string; run: string; optional: boolean; source: "settings" }[];
    retention_full: { daily: number; weekly: number; monthly: number; source: "settings" };
    objectives: { rpo_minutes: number; rto_hours: number; wal_archive_minutes: number; source: "settings" };
    last_success: { at: string; mode: string; type: string; repos: string; source: "pitr" | "settings" } | null;
    last_job: BackupRun | null;
    within_24h: boolean;
  };
  drive_copy: {
    last_job: BackupRun | null;
    last_log_at: string | null;
    ever_succeeded: boolean;
    provisioning: "never_run" | "configured" | "last_run_failed";
    required: { code: string; screen: string; label_en: string; label_ar: string }[];
  };
  alerts: { missing_window_hours: number; missing_rule: string; late_rule: string; check_every_hours: number };
};

export const useBackupSettings = () =>
  useQuery({ queryKey: ["backup-settings"], queryFn: () => api.get<BackupSettings>("/settings/backup") });

/** TEST2-33: Settings > Data > Storage - S3-compatible file storage entered and activated here. */
type StorageSettings = {
  enabled: boolean; endpoint: string; bucket: string; region: string; access_key: string;
  has_secret: boolean; version: number; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  effective: { driver: "s3" | "local"; source: "settings" | "local"; bucket: string | null; endpoint: string | null };
};
type StorageSave = {
  enabled: boolean; endpoint: string; bucket: string; region: string; access_key: string;
  secret_key?: string; clear_secret?: boolean; reason: string; version: number;
};
export const useStorageSettings = () =>
  useQuery({ queryKey: ["storage-settings"], queryFn: () => api.get<StorageSettings>("/settings/storage"), retry: false });
export const useSaveStorageSettings = () => {
  const qc = useQueryClient();
  return useMutation<StorageSettings, ApiError, StorageSave>({
    mutationFn: ({ version, ...body }) => api.put("/settings/storage", { body, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["storage-settings"] }),
  });
};
export const useTestStorageSettings = () =>
  useMutation<{ ok: boolean; detail: string }, ApiError, Omit<StorageSave, "enabled" | "reason" | "version">>({
    mutationFn: (body) => api.post("/settings/storage/test", { body }),
  });


/** Activation: backup destination/schedule/retention, run now, and the actual restore drill. */
type BackupActivation = components["schemas"]["BackupActivation"];
type BackupActivationSave = components["schemas"]["BackupActivationSave"] & { version: number };
export const useBackupActivation = () =>
  useQuery({ queryKey: ["backup-activation"], queryFn: async () => (await backupStatus(backupApi)) as BackupActivationStatus as BackupActivation, retry: false });
export const useBackupObjects = () =>
  useQuery({ queryKey: ["backup-activation-objects"], queryFn: () => backupObjects(backupApi), retry: false });
export const useSaveBackupActivation = () => {
  const qc = useQueryClient();
  return useMutation<BackupActivation, ApiError, BackupActivationSave>({
    mutationFn: ({ version, ...body }) => api.put("/settings/backup/activation", { body, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-activation"] }),
  });
};
export const useTestBackupActivation = () =>
  useMutation<{ ok: boolean; detail: string; scratch_database: { can_create: boolean; detail: string } }, ApiError, Omit<BackupActivationSave, "enabled" | "reason" | "version">>({
    mutationFn: (body) => api.post("/settings/backup/activation/test", { body }),
  });
export const useRunBackup = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { reason: string }>({
    mutationFn: (body) => api.post("/settings/backup/activation/run", { body }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-activation"] }),
  });
};
export const useSyncBackupObjects = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { reason: string }>({
    mutationFn: (body) => backupSync(backupApi, body.reason),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-activation"] }),
  });
};
export const useEnableRestoreDrill = () => {
  const qc = useQueryClient();
  return useMutation<{ can_create: boolean; detail: string }, ApiError, { reason: string }>({
    mutationFn: (body) => api.post("/settings/backup/activation/drill/enable", { body }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-activation"] }),
  });
};
export const useDeleteBackupConnection = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { reason: string }>({
    mutationFn: (body) => backupDelete(backupApi, body.reason),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-activation"] }),
  });
};
const restoreForm = (file: File, fields: Record<string, string>) => {
  const fd = new FormData(); fd.append("file", file);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
export const useRestoreTest = () =>
  useMutation<{ ok: boolean; detail: string; entries: number; scratch_database: { can_create: boolean; detail: string } }, ApiError, File>({
    mutationFn: (file) => api.post("/settings/backup/restore/test", { body: restoreForm(file, {}) }),
  });
export const useRestoreLive = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { file: File; reason: string; confirm: string }>({
    mutationFn: ({ file, reason, confirm }) => api.post("/settings/backup/restore/live", { body: restoreForm(file, { reason, confirm }) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-activation"] }),
  });
};
export const useRestoreRun = () => {
  const qc = useQueryClient();
  return useMutation<Record<string, unknown>, ApiError, { file: File; reason: string; confirm: string }>({
    mutationFn: ({ file, reason, confirm }) => api.post("/settings/backup/restore/run", { body: restoreForm(file, { reason, confirm }) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-activation"] }),
  });
};

/** Archiving/retention (12430): one policy per domain on the Backup screen. */
type ArchiveDomain = "notifications" | "mail" | "audit";
export type ArchivePolicy = {
  domain: ArchiveDomain; enabled: boolean; retention_days: number; archive_before_delete: boolean;
  legal_hold: boolean; schedule_enabled: boolean; schedule_hour: number;
  version: number; updated_at: string | null; updated_by: string | null;
  last_run: Record<string, unknown> | null; archived_total: number;
};
type ArchiveSave = {
  domain: ArchiveDomain; enabled: boolean; retention_days: number; archive_before_delete: boolean;
  legal_hold: boolean; schedule_enabled: boolean; schedule_hour: number; reason: string; version: number;
};
export const useArchivePolicies = () =>
  useQuery({ queryKey: ["backup-archiving"], queryFn: () => api.get<{ items: ArchivePolicy[] }>("/settings/backup/archiving"), retry: false });
export const useSaveArchivePolicy = () => {
  const qc = useQueryClient();
  return useMutation<ArchivePolicy, ApiError, ArchiveSave>({
    mutationFn: ({ domain, version, ...body }) => api.put(`/settings/backup/archiving/${domain}`, { body, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-archiving"] }),
  });
};
export const useTestArchivePolicy = () =>
  useMutation<{ domain: string; due: number; dry_run: boolean }, ApiError, ArchiveDomain>({
    mutationFn: (domain) => api.post(`/settings/backup/archiving/${domain}/test`, { body: {} }),
  });
export const useRunArchivePolicy = () => {
  const qc = useQueryClient();
  return useMutation<{ domain: string; archived: number; deleted: number }, ApiError, { domain: ArchiveDomain; reason: string }>({
    mutationFn: ({ domain, reason }) => api.post(`/settings/backup/archiving/${domain}/run`, { body: { reason } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-archiving"] }),
  });
};
export const useResetArchivePolicy = () => {
  const qc = useQueryClient();
  return useMutation<ArchivePolicy, ApiError, { domain: ArchiveDomain; reason: string; version: number }>({
    mutationFn: ({ domain, reason, version }) => api.post(`/settings/backup/archiving/${domain}/reset`, { body: { reason }, version }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backup-archiving"] }),
  });
};
