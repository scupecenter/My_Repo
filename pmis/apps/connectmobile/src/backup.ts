/**
 * Backup, restore and Drive (package 28) on Connect Mobile: read-only status
 * plus the admin actions the Settings screen exposes (test, sync destination
 * objects, complete delete). The sealed secret is never returned by the API
 * and never held here; every call rides the signed-in session.
 */
export interface BackupActivationStatus {
  enabled: boolean;
  destination: 'local' | 's3' | 'drive';
  schedule_hour: number;
  retention_copies: number;
  has_secret: boolean;
  backup_conflict_policy?: 'manual' | 'external_wins' | 'local_wins';
  pitr_enabled?: boolean;
  pitr_repo1?: string;
  pitr_repo2?: string;
  pitr_weekly_repo?: string;
  pitr_monthly_repo?: string;
  pitr_s3_access_key?: string;
  pitr_has_s3_secret?: boolean;
  pitr_sftp_host_fingerprints?: Record<string, string>;
  pitr_provisioned?: Record<string, unknown> | null;
  last_pitr_run?: Record<string, unknown> | null;
  files_enabled?: boolean;
  files_repository?: string;
  files_s3_access_key?: string;
  files_has_password?: boolean;
  files_has_s3_secret?: boolean;
  files_sftp_host_fingerprint?: string;
  files_provisioned?: Record<string, unknown> | null;
  last_files_run?: Record<string, unknown> | null;
  last_run?: Record<string, unknown> | null;
  last_restore?: Record<string, unknown> | null;
}

export interface BackupApi {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  del<T>(path: string, body: unknown): Promise<T>;
}

export const BACKUP_CATALOGUE = {
  key: 'backup_restore',
  tab: 6,
  label_en: 'Backup, restore and Drive',
  label_ar: 'النسخ الاحتياطي والاستعادة وDrive',
  default_enabled: false,
} as const;

export async function backupStatus(api: BackupApi): Promise<BackupActivationStatus> {
  return api.get<BackupActivationStatus>('/settings/backup/activation');
}

export async function backupObjects(
  api: BackupApi, limit = 100, offset = 0,
): Promise<{ items: unknown[]; total: number; limit: number; offset: number }> {
  return api.get(`/settings/backup/activation/objects?limit=${limit}&offset=${offset}`);
}

export async function backupSync(api: BackupApi, reason: string): Promise<Record<string, unknown>> {
  return api.post('/settings/backup/activation/sync', { reason });
}

export async function backupDelete(api: BackupApi, reason: string): Promise<Record<string, unknown>> {
  return api.del('/settings/backup/activation', { reason });
}
