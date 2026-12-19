import { createHash } from 'node:crypto';

/**
 * The effective file-storage configuration (TEST2-33, direct activation).
 * Settings > Data > Storage (setting storage.s3, migration 12322) is the
 * only S3 source: while it is enabled and complete it decides, otherwise
 * local disk decides. The server environment never activates S3. The
 * settings service refreshes this cache from the database (30 s, and at
 * once after a save), so turning S3 on in Settings needs no restart and
 * no environment edit.
 */
export interface S3RuntimeConfig {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  region: string;
}

let fromSettings: S3RuntimeConfig | null = null;

/**
 * Identity of one S3 configuration for client caching and de-duplication. The secret
 * participates as its SHA-256, so rotating only the secret key in Settings replaces the
 * cached client at once instead of silently keeping the old credential.
 */
export function s3Fingerprint(cfg: S3RuntimeConfig): string {
  const secret = createHash('sha256').update(cfg.secretKey).digest('hex');
  return [cfg.endpoint, cfg.bucket, cfg.region, cfg.accessKey, secret].join('|');
}

/** Replace the settings half (null = the setting is off or incomplete; local disk decides). */
export function applyStorageSettings(cfg: S3RuntimeConfig | null): void {
  fromSettings = cfg && cfg.endpoint && cfg.bucket && cfg.accessKey && cfg.secretKey ? cfg : null;
}

export function settingsS3(): S3RuntimeConfig | null {
  return fromSettings;
}

/** Where new objects go, and which source decided it (Settings shows this). */
export function effectiveStorage(): { driver: 's3' | 'local'; source: 'settings' | 'local'; s3: S3RuntimeConfig | null } {
  if (fromSettings) return { driver: 's3', source: 'settings', s3: fromSettings };
  return { driver: 'local', source: 'local', s3: null };
}
