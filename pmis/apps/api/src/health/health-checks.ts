import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { accessSync, constants, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { loadPdfEngineConfig } from '../db/pdf-engine-config';
import { pdfHealthWord, type PdfHealthWord } from '../pdf/pdf.service';
import { sealVaultProcessState } from '../trust/trust-seal';
import { trustBundleWord, type TrustBundleWord } from '../common/release-trust';

export type StorageWord = 'ok' | 'failing';
/** ok: the database carries the level of the code. behind: it carries an older one. unmanaged: no level was recorded (a development or test database). */
export type MigrationsWord = 'ok' | 'behind' | 'unmanaged';
/** ok/missing/disabled from the central pmo_exports activation; unknown when that setting cannot be read. */
export type PdfWord = PdfHealthWord | 'unknown';
/** ARC-06: ok = vault open or not configured; locked = configured but this process cannot open it. */
export type SealWord = 'ok' | 'locked';
/** RUN-01: ok = a currently active vendor key; missing = packages refused, API still boots. */
export type TrustWord = TrustBundleWord;
/** ok: a Chromium binary was found. missing: none found (the PDF engine is optional). */
export type PdfWord = 'ok' | 'missing' | 'off';

/** The binaries the PDF engine looks for, in order (the same list the Report Center uses). */
export const PDF_CHROMIUM_CANDIDATES = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];

/** Fallback only: the admin setting storage_timeout_ms (9373) governs; this is its default. */
const S3_TIMEOUT_MS = 3000;

/** The newest migration folder shipped with this code (names sort by their four digit number). Null when the folder cannot be read. */
export function shippedMigrationLevel(dir: string = join(process.cwd(), 'prisma', 'migrations')): string | null {
  try {
    const names = readdirSync(dir).filter((n) => /^\d{4,12}_[a-z0-9_]+$/.test(n)).sort();
    // ARC-05: timestamp folders apply after every legacy folder.
    const stamps = names.filter((n) => /^\d{12}_/.test(n));
    const ordered = stamps.length > 0 ? stamps : names;
    return ordered.length > 0 ? (ordered[ordered.length - 1] as string) : null;
  } catch {
    return null;
  }
}

/** Pure: how the level recorded in the database compares with the level of the code. */
export function migrationsWord(recorded: string | null, shipped: string | null): MigrationsWord {
  if (!recorded || !shipped) return 'unmanaged';
  return recorded >= shipped ? 'ok' : 'behind';
}

function nearestExisting(path: string): string {
  let p = resolve(path);
  while (!existsSync(p)) {
    const up = dirname(p);
    if (up === p) break;
    p = up;
  }
  return p;
}

/**
 * The checks behind GET /health that are not about mail, jobs or the log chain. Each answers one word and never an error text, a path or a
 * name: the endpoint has no session. The installer and update.sh read these words before they call an installation good.
 */
@Injectable()
export class HealthChecks {
  private s3?: S3Client;
  constructor(private readonly db: DbService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async storage(timeoutMs: number = S3_TIMEOUT_MS): Promise<StorageWord> {
    const st = this.config.storage;
    try {
      if (st.driver === 'local') {
        accessSync(nearestExisting(st.localDir), constants.W_OK);
        return 'ok';
      }
      const cfg = st.s3;
      if (!cfg) return 'failing';
      this.s3 ??= new S3Client({
        endpoint: cfg.endpoint, region: cfg.region, forcePathStyle: true,
        credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
        maxAttempts: 1, requestHandler: { requestTimeout: timeoutMs, connectionTimeout: timeoutMs },
      });
      await this.s3.send(new HeadBucketCommand({ Bucket: cfg.bucket }));
      return 'ok';
    } catch {
      return 'failing';
    }
  }

  /** The installer records the level it applied as a database setting (`workspace.migration_level`); the app role reads it from the catalogue, no new right needed.
   * The level is read from the database setting, preferring `workspace.migration_level`; an alternate key is read when the first is unset, so databases
   * that have not re-recorded yet keep reporting their level. */
  async migrations(): Promise<MigrationsWord> {
    const rows = await this.db.client.$queryRaw<{ v: string }[]>(Prisma.sql`
      SELECT split_part(s, '=', 2) AS v
        FROM pg_db_role_setting r, unnest(r.setconfig) s
       WHERE r.setrole = 0 AND r.setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
         AND (s LIKE 'workspace.migration_level=%' OR s LIKE 'sham.migration_level=%'
              OR s LIKE 'gsdn.migration_level=%')
       ORDER BY (s LIKE 'workspace.migration_level=%') DESC,
                (s LIKE 'sham.migration_level=%') DESC LIMIT 1`);
    return migrationsWord(rows[0]?.v ?? null, shippedMigrationLevel());
  }

  /** ARC-06 health word: a locked seal vault is visible on GET /health, one
   * word only, never a fingerprint, mode detail or error text. */
  seal(): SealWord {
    const st = sealVaultProcessState();
    return st.configured && !st.unlocked ? 'locked' : 'ok';
  }

  trust(): TrustWord {
    return trustBundleWord(this.config.trustAnchors?.trustBundle ?? null);

  async pdf(): Promise<PdfWord> {
    // DIRECT-ACT-48: the same central pmo_exports activation every PDF consumer reads, through the
    // no-session pdf_engine_cfg() door: a switched-off engine answers disabled, an admin-entered
    // path must itself be executable (never a fallback to the usual paths), and no path is returned.
    try {
      return pdfHealthWord(await loadPdfEngineConfig(this.db));
    } catch {
      return 'unknown';
  pdf(): PdfWord {
    if (process.env.PDF_ENGINE === 'off') return 'off';
    const own = process.env.PDF_CHROMIUM_PATH?.trim();
    for (const p of own ? [own, ...PDF_CHROMIUM_CANDIDATES] : PDF_CHROMIUM_CANDIDATES) {
      try {
        accessSync(p, constants.X_OK);
        return 'ok';
      } catch { /* next */ }
    }
  }
}

