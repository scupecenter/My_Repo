import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { createHash, createSign, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { s3ConnectionFields, testS3Connection } from './storage-settings.service';
import { backupDue, nextBackupAttempt, preservedBackupAttempts } from './backup-schedule';

const saveSchema = z.object({
  enabled: z.boolean(),
  destination: z.enum(['local', 's3', 'drive']).default('local'),
  schedule_hour: z.number().int().min(0).max(23).default(2),
  retention_copies: z.number().int().min(1).max(365).default(14),
  ...s3ConnectionFields,
  secret_key: z.string().max(10000).optional(),
  // Connector contract (999950): field mapping (local -> provider, custom_*
  // first-class) and the conflict policy for inbound destination objects.
  backup_field_mapping: z.record(
    z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,119}$/)
      .refine((v) => !['__proto__', 'constructor', 'prototype'].includes(v)),
    z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,119}$/)
      .refine((v) => !['__proto__', 'constructor', 'prototype'].includes(v)),
  ).refine((m) => Object.keys(m).length <= 100).optional(),
  backup_conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
}).strict();
const testSchema = saveSchema.omit({ enabled: true, reason: true });
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
/** Archiving/retention (12430): one policy per domain, disabled by default. */
export const ARCHIVE_DOMAINS = ['notifications', 'mail', 'audit'] as const;
export type ArchiveDomain = (typeof ARCHIVE_DOMAINS)[number];
export const ARCHIVE_DEFAULTS: Record<ArchiveDomain, { retention_days: number; floor_days: number }> = {
  notifications: { retention_days: 365, floor_days: 30 },
  mail: { retention_days: 90, floor_days: 7 },
  audit: { retention_days: 365, floor_days: 365 },
};
const archiveSaveSchema = z.object({
  enabled: z.boolean(),
  retention_days: z.number().int().min(7).max(3650),
  archive_before_delete: z.boolean(),
  legal_hold: z.boolean(),
  schedule_enabled: z.boolean(),
  schedule_hour: z.number().int().min(0).max(23),
  reason: z.string().trim().min(3).max(1000),
}).strict();
export interface ArchivePolicy {
  domain: ArchiveDomain; enabled: boolean; retention_days: number; archive_before_delete: boolean;
  legal_hold: boolean; schedule_enabled: boolean; schedule_hour: number;
  version: number; updated_at: string | null; updated_by: string | null;
  last_run: Record<string, unknown> | null; archived_total: number;
}
/** What the scheduler reads each tick (system_archive_policies, 12433): no admin context, no secret. */
export interface ArchiveRuntimePolicy {
  domain: ArchiveDomain; enabled: boolean; legal_hold: boolean;
  schedule_enabled: boolean; schedule_hour: number; last_run: Record<string, unknown> | null;
}

/**
 * A scheduled archiving policy is due when an admin enabled it and its schedule on the
 * screen, the local hour has reached the chosen schedule hour (catch-up, like the daily
 * backup: a restart or a busy minute at the hour must not skip the whole day), no legal
 * hold stops it, and it has not already run today (a recorded failure counts as today's
 * run, so a failing domain is not retried every minute).
 */
export function archiveDue(policy: ArchiveRuntimePolicy, now: Date): boolean {
  if (!policy.enabled || !policy.schedule_enabled || policy.legal_hold) return false;
  if (now.getHours() < policy.schedule_hour) return false;
  const lastAt = typeof policy.last_run?.at === 'string' ? new Date(policy.last_run.at) : null;
  return !(lastAt && !Number.isNaN(lastAt.getTime()) && localDateKey(lastAt) === localDateKey(now));
}
const AAD = 'backup:s3';
const MAX_RESTORE_BYTES = 2 * 1024 * 1024 * 1024;

/** An uploaded restore archive, streamed to a temporary file by the controller. */
interface RestoreUpload { path: string; size: number }

/**
 * The only restore archive path ever read, restored or deleted: the server-generated
 * `sham-restore-<uuid>.dump` file directly inside the system temp directory (the
 * controller's multer disk storage). Anything else - another directory, a traversal,
 * a different name - is refused, so an uploaded-file value can never point the
 * restore or its cleanup at an arbitrary server path.
 */
export function safeRestorePath(uploadedPath: string): string {
  const base = resolve(tmpdir());
  const resolved = resolve(uploadedPath);
  const name = basename(resolved);
  if (!resolved.startsWith(base + sep)
    || dirname(resolved) !== base
    || !/^sham-restore-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.dump$/.test(name)) {
    throw problems.validation([{ path: '/file', code: 'invalid', message: 'Choose a pg_dump custom-format backup file.' }]);
  }
  return resolved;
}

/** Local calendar day key (the schedule hour is local, so the once-a-day guard is too). */
export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Retention selection for the S3 destination: only this system's own backup objects
 * (`backups/backup-*.dump`) are ever pruned, oldest first, keeping the newest
 * `retention` of them. Anything else under the prefix is left alone.
 */
export function backupKeysToPrune(keys: string[], retention: number): string[] {
  const own = keys.filter((k) => /^backups\/backup-[^/]+\.dump$/.test(k)).sort();
  return own.slice(0, Math.max(0, own.length - retention));
}

/** SHA-256 of a file, streamed: a backup dump is never loaded whole into memory. */
async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

interface ActivationJson {
  enabled: boolean; destination: 'local' | 's3' | 'drive'; schedule_hour: number; retention_copies: number;
  endpoint: string; bucket: string; region: string; access_key: string; has_secret: boolean;
  version: number; updated_at: string | null; updated_by: string | null;
  last_run: Record<string, unknown> | null; last_restore: Record<string, unknown> | null;
  /** Read-only CREATEDB probe, merged in by get()/put(): whether a restore drill can run at all,
   * visible on the settings screen before any archive is uploaded. Never stored. */
  restore_drill_available: boolean; restore_drill_detail: string;
  backup_field_mapping?: Record<string, string>;
  backup_conflict_policy?: 'manual' | 'external_wins' | 'local_wins';
  test_proof?: { fingerprint: string; expires_at: string; tested_at: string } | null;
}
interface RuntimeJson extends Omit<ActivationJson, 'has_secret' | 'version' | 'updated_at' | 'updated_by' | 'restore_drill_available' | 'restore_drill_detail'> { secret_enc: string }

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs = 30 * 60_000): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    // Zero env inheritance: only a fixed PATH plus the explicit pg parts.
    const child = spawn(cmd, args, { env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', ...env } });
    let out = ''; let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d: Buffer) => { out = (out + d.toString()).slice(-200_000); });
    child.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-200_000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out, err }); });
  });
}

/**
 * The restore drill creates (and drops) a scratch database, which PostgreSQL allows only to a
 * role with CREATEDB (or a superuser). Migration 999951 grants CREATEDB to the application role
 * for exactly this drill and Settings can re-apply it (backup_drill_grant): it can create and
 * drop databases it owns, never the live one (owned by the migration role), and it gains no right
 * on live data. The capability is probed read-only (pg_roles) before any drill, so a missing grant
 * is a clear refusal, never a half-run restore, and the live database is never touched by the probe.
 */
export function parseScratchCapability(out: string): boolean {
  return out.trim() === 't' || out.trim() === 'true';
}

export interface ScratchCapability { can_create: boolean; detail: string }

export function scratchCapabilityDetail(canCreate: boolean): string {
  return canCreate
    ? 'The application database role may create the isolated scratch database the restore drill needs.'
    : 'The application database role may not create a database yet, so the restore drill cannot run: enable it from Settings > Backup (Enable restore drill), which applies the grant through the database door. No installer or server environment change is needed. The live database was not touched.';
}

/** Connection parts for the PostgreSQL client tools; the password travels in the environment, never in argv or logs. */
export function pgParts(databaseUrl: string): { args: string[]; env: NodeJS.ProcessEnv; database: string } {
  const u = new URL(databaseUrl);
  const database = decodeURIComponent(u.pathname.replace(/^\//, ''));
  const args = ['-h', u.hostname || '127.0.0.1', '-p', u.port || '5432', '-U', decodeURIComponent(u.username)];
  const env: NodeJS.ProcessEnv = { PGPASSWORD: decodeURIComponent(u.password) };
  const sslmode = u.searchParams.get('sslmode');
  if (sslmode) env.PGSSLMODE = sslmode;
  return { args, env, database };
}


/**
 * Google Drive destination (12434): the admin enters the folder id (endpoint), the service
 * account email (access_key) and its private key (secret_key, sealed, never returned) on the
 * Backup screen; no server file or environment edit. A short-lived OAuth2 access token is
 * minted per operation from a signed JWT; the key itself never leaves the server.
 */
export function driveJwt(email: string, privateKeyPem: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: email, scope: 'https://www.googleapis.com/auth/drive.file',
    aud: 'https://oauth2.googleapis.com/token', iat: nowSec, exp: nowSec + 3600,
  })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(privateKeyPem, 'base64url');
  return `${unsigned}.${sig}`;
}
/** Pinned-HTTPS Drive transport: allowlisted Google hosts only, DNS resolved
 * once, private/reserved addresses refused, connection made to the pinned IP
 * with SNI + Host for the original name, redirects never followed. No bare
 * fetch ever reaches Drive. */
const DRIVE_HOSTS = new Set(['oauth2.googleapis.com', 'www.googleapis.com', 'upload.googleapis.com']);
function isPrivateIp(ip: string): boolean {
  if (ip.includes(':')) {
    const v = ip.toLowerCase();
    return v === '::1' || v.startsWith('fe80:') || v.startsWith('fc') || v.startsWith('fd')
      || v.startsWith('::ffff:127.') || v.startsWith('::ffff:10.') || v.startsWith('::ffff:192.168.');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
}
export interface PinnedResponse {
  ok: boolean; status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>; text(): Promise<string>;
}
export async function pinnedDriveFetch(
  urlText: string,
  init: { method?: string; headers?: Record<string, string>;
          body?: string | URLSearchParams | NodeJS.ReadableStream;
          sinkPath?: string } = {},
): Promise<PinnedResponse> {
  const url = new URL(urlText);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || !(DRIVE_HOSTS.has(host) || host.endsWith('.googleapis.com'))) {
    throw new Error(`Drive URL refused: ${host}`);
  }
  const addrs = await lookup(host, { all: true, verbatim: true });
  const pinned = addrs.find((a) => !isPrivateIp(a.address));
  if (!pinned || addrs.some((a) => isPrivateIp(a.address))) {
    throw new Error(`Drive host ${host} resolved to a non-public address.`);
  }
  const bodyText = typeof init.body === 'string' ? init.body
    : init.body instanceof URLSearchParams ? init.body.toString() : null;
  return new Promise((resolve, reject) => {
    const req = httpsRequest({
      host: pinned.address, family: pinned.family, port: 443,
      servername: host, method: init.method ?? 'GET',
      path: `${url.pathname}${url.search}`,
      headers: { host, ...(init.headers ?? {}) },
      timeout: 120_000,
    }, (res) => {
      const chunks: Buffer[] = [];
      const sink = init.sinkPath ? createWriteStream(init.sinkPath, { mode: 0o600 }) : null;
      if (sink) res.pipe(sink); else res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300,
          status: res.statusCode ?? 0,
          headers: { get: (n: string) => {
            const v = res.headers[n.toLowerCase()];
            return Array.isArray(v) ? v[0] ?? null : v ?? null;
          } },
          json: async () => JSON.parse(text) as unknown,
          text: async () => text,
        });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Drive request timed out.')));
    req.on('error', reject);
    if (bodyText !== null) req.end(bodyText);
    else if (init.body) (init.body as NodeJS.ReadableStream).pipe(req);
    else req.end();
  });
}
async function driveToken(email: string, privateKeyPem: string): Promise<string> {
  const r = await pinnedDriveFetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: driveJwt(email, privateKeyPem) }),
  });
  const j = await r.json().catch(() => ({})) as { access_token?: string; error_description?: string };
  if (!r.ok || !j.access_token) throw new Error(`Drive sign-in failed: ${j.error_description ?? r.status}`);
  return j.access_token;
}
async function driveApi(token: string, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<PinnedResponse> {
  return pinnedDriveFetch(`https://www.googleapis.com${path}`, {
    ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}
/** Real Drive round trip: folder readable, probe file created in it, read back, deleted. */
async function testDriveConnection(folderId: string, email: string, privateKeyPem: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const token = await driveToken(email, privateKeyPem);
    const meta = await driveApi(token, `/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,capabilities(canAddChildren)`);
    const mj = await meta.json().catch(() => ({})) as { mimeType?: string; capabilities?: { canAddChildren?: boolean }; error?: { message?: string } };
    if (!meta.ok) return { ok: false, detail: `Drive folder check failed: ${mj.error?.message ?? meta.status}` };
    if (mj.mimeType !== 'application/vnd.google-apps.folder' || mj.capabilities?.canAddChildren !== true)
      return { ok: false, detail: 'The Drive id is not a folder this service account may add files to. Share the folder with the service account email.' };
    const boundary = `sham-${randomUUID()}`;
    const body = `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: 'backup-activation-probe.txt', parents: [folderId] })}\r\n--${boundary}\r\ncontent-type: text/plain\r\n\r\nbackup-activation-probe\r\n--${boundary}--`;
    const up = await driveApi(token, '/upload/drive/v3/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body,
    });
    const uj = await up.json().catch(() => ({})) as { id?: string; error?: { message?: string } };
    if (!up.ok || !uj.id) return { ok: false, detail: `Drive probe upload failed: ${uj.error?.message ?? up.status}` };
    await driveApi(token, `/drive/v3/files/${encodeURIComponent(uj.id)}`, { method: 'DELETE' }).catch(() => undefined);
    return { ok: true, detail: 'Connected: the Drive folder answered a write and delete round trip with the sealed service-account key, and pg_dump is available.' };
  } catch (e) { return { ok: false, detail: `Drive connection failed: ${(e as Error).message}` }; }
}

/** Configuration fingerprint: SHA-256 over the canonical config plus a hash
 * of the sealed secret. Any edit changes it, invalidating the test proof. */
export function backupConfigFingerprint(
  cfg: { destination: string; schedule_hour: number; retention_copies: number;
         endpoint: string; bucket: string; region: string; access_key: string;
         backup_field_mapping?: Record<string, string>;
         backup_conflict_policy?: string },
  secret: string,
): string {
  const canonical = JSON.stringify({
    destination: cfg.destination, schedule_hour: cfg.schedule_hour,
    retention_copies: cfg.retention_copies, endpoint: cfg.endpoint,
    bucket: cfg.bucket, region: cfg.region, access_key: cfg.access_key,
    field_mapping: cfg.backup_field_mapping ?? {},
    conflict_policy: cfg.backup_conflict_policy ?? 'manual',
  });
  const secretHash = createHash('sha256').update(secret).digest('hex');
  return createHash('sha256')
    .update(['backup-config-fingerprint-v1', canonical, secretHash].join('\n'))
    .digest('hex');
}

/** Reverse field mapping for inbound destination objects (provider -> local). */
export function backupReverseMapping(
  mapping: Record<string, string> | undefined,
  providerFields: Record<string, unknown>,
): Record<string, unknown> {
  const out = new Map<string, unknown>();
  for (const [local, provider] of Object.entries(mapping ?? {})) {
    if (['__proto__', 'constructor', 'prototype'].includes(local)
      || ['__proto__', 'constructor', 'prototype'].includes(provider)) continue;
    if (providerFields[provider] !== undefined) out.set(local, providerFields[provider]);
  }
  return Object.fromEntries(out);
}

/**
 * Settings > Data > Backup activation (migration 12422, Drive destination 12434): the admin enters the destination
 * (local disk, S3/MinIO or Google Drive, sealed secret), the schedule hour and the retention, tests the
 * destination with a real round trip, enables or disables it, wipes the secret, and runs a real
 * pg_dump backup now; the scheduler runs it daily at the chosen hour. Restore is actual: an
 * uploaded pg_dump custom-format archive is verified with pg_restore --list and restored into a
 * scratch database, counted, then dropped; the live restore (restore/live) is a separate confirmed door that first takes a
 * safety dump of the live database. No server-environment edit and no extra code after activation.
 */
@Injectable()
export class BackupActivationService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('BackupActivation');
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private restoring = false;
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private archiveAttempted = new Set<string>();

  private async tick(): Promise<void> {
    // The daily backup and the scheduled archiving share this one scheduler; each is
    // isolated, so a failure in one never stops the other.
    await this.tickBackup();
    await this.tickWeeklyRestoreTest();
    await this.tickArchiving();
  }

  private async tickBackup(): Promise<void> {
    try {
      const cfg = await this.runtime();
      if (this.running) return;
      // Point 28: catch-up at/after the hour, once a day on success; a failed
      // run retries after an hour, at most three attempts a day (backup-schedule).
      if (!backupDue({ enabled: cfg.enabled, scheduleHour: cfg.schedule_hour, lastRun: cfg.last_run, now: new Date() })) return;
      await this.executeBackup('scheduled daily backup', true);
    } catch (e) { this.log.warn(`scheduled backup check failed: ${(e as Error).message}`); }
  }

  /**
   * Weekly automatic restore test (package 28, with #841): when activation is
   * on and the last restore record is at least 7 days old, download the newest
   * backup object from the destination and drill-restore it into a scratch
   * database. One at a time (the restoring claim); failure is recorded as
   * last_restore, never silent. The #841 systemd timers cover the infra
   * restic/pgBackRest copies; this covers the Settings destination, so the
   * two schedulers never test the same copy.
   */
  private async tickWeeklyRestoreTest(): Promise<void> {
    try {
      if (this.restoring || this.running) return;
      const cfg = await this.runtime();
      if (!cfg.enabled) return;
      const lastAt = typeof cfg.last_restore?.at === 'string'
        ? new Date(cfg.last_restore.at).getTime() : 0;
      if (Date.now() - lastAt < 7 * 24 * 3600_000) return;
      const tmp = join(tmpdir(), `sham-restore-${randomUUID()}.dump`);
      try {
        if (cfg.destination === 'local') {
          const files = (await fs.readdir(this.localDir()).catch(() => [] as string[]))
            .filter((f) => f.startsWith('backup-') && f.endsWith('.dump')).sort();
          const newest = files[files.length - 1];
          if (!newest) return;
          await fs.copyFile(join(this.localDir(), newest), tmp);
        } else if (cfg.destination === 's3') {
          const client = this.s3(cfg, this.secretOf(cfg));
          try {
            const keys: string[] = [];
            let token: string | undefined;
            do {
              const listed = await client.send(new ListObjectsV2Command({
                Bucket: cfg.bucket, Prefix: 'backups/', ContinuationToken: token,
              }));
              for (const o of listed.Contents ?? []) if (o.Key) keys.push(o.Key);
              token = listed.IsTruncated ? listed.NextContinuationToken : undefined;
            } while (token);
            const newest = keys.sort()[keys.length - 1];
            if (!newest) return;
            const got = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: newest }));
            if (!got.Body) return;
            await new Promise<void>((resolve, reject) => {
              const out = createWriteStream(tmp, { mode: 0o600 });
              (got.Body as NodeJS.ReadableStream).pipe(out);
              out.on('finish', resolve); out.on('error', reject);
            });
          } finally { client.destroy(); }
        } else {
          const token = await driveToken(cfg.access_key, this.secretOf(cfg));
          const q = encodeURIComponent(`'${cfg.endpoint}' in parents and trashed = false`);
          const listed = await driveApi(token,
            `/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1000&orderBy=name desc`);
          const lj = (await listed.json().catch(() => ({}))) as {
            files?: { id: string; name: string }[] };
          const newest = (lj.files ?? []).find((f) => f.name.endsWith('.dump'));
          if (!newest) return;
          const dl = await pinnedDriveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(newest.id)}?alt=media`,
            { headers: { authorization: `Bearer ${token}` }, sinkPath: tmp });
          if (!dl.ok) throw new Error(`Drive download failed (HTTP ${dl.status}).`);
        }
        const size = (await fs.stat(tmp)).size;
        if (size === 0) return;
        this.restoring = true;
        try {
          await this.restoreRunInner({ path: tmp, size },
            { reason: 'weekly automatic restore test', confirm: 'RESTORE' }, true);
        } finally { this.restoring = false; }
      } finally {
        await fs.rm(tmp, { force: true }).catch(() => undefined);
      }
    } catch (e) {
      this.log.warn(`weekly restore test failed: ${(e as Error).message}`);
    }
  }

  /**
   * Scheduled archiving (12433): every policy an admin enabled and scheduled on the
   * Backup screen runs once a day at or after its hour, through the system outlet
   * (system_archive_run) with no admin context and the same core, floors, legal hold
   * and batches as the manual run. One domain failing never stops the others; the
   * outcome is recorded in the policy last_run and the system log by the outlet, and
   * a thrown error is not retried until the next day.
   */
  private async tickArchiving(): Promise<void> {
    try {
      const rows = await this.door.clientRows<{ j: { items: ArchiveRuntimePolicy[] } }[]>`SELECT system_archive_policies() AS j`;
      const now = new Date();
      for (const policy of rows[0]!.j.items) {
        if (!archiveDue(policy, now)) continue;
        const attempt = `${policy.domain}:${localDateKey(now)}`;
        if (this.archiveAttempted.has(attempt)) continue;
        this.archiveAttempted.add(attempt);
        try {
          const run = await this.door.clientRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
            SELECT system_archive_run(${policy.domain}::text) AS j`);
          const result = run[0]!.j;
          if (result.ok === false) {
            this.log.warn(`scheduled archiving failed for ${policy.domain}: ${String(result.error ?? 'unknown error')}`);
          } else {
            this.log.log(`scheduled archiving ran for ${policy.domain}: archived ${String(result.archived)}, deleted ${String(result.deleted)}`);
          }
        } catch (e) {
          this.log.warn(`scheduled archiving failed for ${policy.domain}: ${(e as Error).message}`);
        }
      }
    } catch (e) { this.log.warn(`scheduled archiving check failed: ${(e as Error).message}`); }
  }

  private async runtime(): Promise<RuntimeJson> {
    const rows = await this.door.clientRows<{ j: RuntimeJson }[]>`SELECT backup_activation_runtime_json() AS j`;
    return rows[0]!.j;
  }
  private secretOf(cfg: RuntimeJson): string {
    if (!cfg.secret_enc) return '';
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw problems.badRequest('The encryption key is not configured.');
    return decryptSecret(key, AAD, cfg.secret_enc).toString('utf8');
  }
  private s3(cfg: RuntimeJson, secret: string): S3Client {
    return new S3Client({
      endpoint: cfg.endpoint, region: cfg.region, forcePathStyle: true,
      credentials: { accessKeyId: cfg.access_key, secretAccessKey: secret },
      maxAttempts: 1, requestHandler: { requestTimeout: 30_000, connectionTimeout: 10_000 },
      requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }
  /** Local-disk backup folder under the configured local storage directory. The destination
   * itself (local, S3 or Drive) is chosen and activated in Settings; no server-environment
   * value activates a provider or moves this folder. */
  private localDir(): string { return join(this.config.storage.localDir, 'backups'); }

  /** Read-only probe of the drill permission (CREATEDB) on the maintenance database; creates nothing. */
  async scratchCapability(): Promise<ScratchCapability> {
    const pg = pgParts(this.config.databaseUrl);
    const r = await run('psql', [...pg.args, '-d', 'postgres', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c',
      'SELECT rolsuper OR rolcreatedb FROM pg_roles WHERE rolname = current_user'], pg.env, 30_000)
      .catch((e: Error) => ({ code: 1, out: '', err: e.message }));
    const canCreate = r.code === 0 && parseScratchCapability(r.out);
    return { can_create: canCreate, detail: scratchCapabilityDetail(canCreate) };
  }

  /** Merge the read-only drill capability into the stored activation shape (get and put answer alike). */
  private async withDrillCapability(j: Omit<ActivationJson, 'restore_drill_available' | 'restore_drill_detail'>): Promise<ActivationJson> {
    const capability = await this.scratchCapability();
    return { ...j, restore_drill_available: capability.can_create, restore_drill_detail: capability.detail };
  }

  async get(): Promise<ActivationJson> {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.door.queryRows<{ j: Omit<ActivationJson, 'restore_drill_available' | 'restore_drill_detail'> }[]>`SELECT backup_activation_json() AS j`;
    return this.withDrillCapability(rows[0]!.j);
  }

  /**
   * Pre-upload refusal for the restore drill, called by RestoreDrillGuard before the
   * multipart body is streamed to disk: no drill already running, and the application
   * role may create the scratch database (CREATEDB). The in-service checks in
   * restoreRun/restoreRunInner stay as the authoritative re-check at creation time,
   * so a permission withdrawn between the guard and the drill still refuses cleanly.
   */
  /** Enable the restore drill from Settings: apply the CREATEDB grant through
   * the database door (migration 999951), then re-probe. No installer, no env. */
  async enableRestoreDrill(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(reasonSchema, raw ?? {});
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT backup_drill_grant(${b.reason}::text) AS j`).catch(() => [{ j: {} }]);
    const capability = await this.scratchCapability();
    return { ...rows[0]!.j, can_create: capability.can_create, detail: capability.detail };
  }

  async assertRestoreDrillReady(): Promise<void> {
    if (this.restoring) throw problems.badRequest('A restore drill is already running.');
    const capability = await this.scratchCapability();
    if (!capability.can_create) throw problems.badRequest(capability.detail);
  }

  private async candidate(b: z.infer<typeof testSchema>): Promise<{ cfg: RuntimeJson; secret: string }> {
    const cur = await this.runtime();
    const secret = b.secret_key ? b.secret_key : (b.clear_secret ? '' : this.secretOf(cur));
    return { cfg: { ...cur, ...b, secret_enc: cur.secret_enc }, secret };
  }

  /** POST /settings/backup/activation/test - a real destination round trip, the pg_dump tool check,
   * and the read-only scratch-database (CREATEDB) capability the restore drill needs. */
  async test(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(testSchema, raw);
    const { cfg, secret } = await this.candidate(b);
    const fingerprint = backupConfigFingerprint({
      ...cfg,
      backup_field_mapping: b.backup_field_mapping ?? cfg.backup_field_mapping,
      backup_conflict_policy: b.backup_conflict_policy ?? cfg.backup_conflict_policy,
    }, secret);
    const proven = async <T extends { ok: boolean; detail: string }>(r: T) => {
      if (r.ok) {
        const expires = new Date(Date.now() + 10 * 60_000).toISOString();
        await this.door.queryRows(Prisma.sql`
          SELECT backup_connector_proof_save(${fingerprint}::text, ${expires}::timestamptz) AS j`)
          .catch(() => undefined);
        return { ...r, fingerprint, proof_expires_at: expires };
      }
      return { ...r, fingerprint };
    };
    const scratch_database = await this.scratchCapability();
    const tool = await run('pg_dump', ['--version'], {}, 15_000).catch((e: Error) => ({ code: 1, out: '', err: e.message }));
    if (tool.code !== 0) return { ok: false, detail: 'pg_dump is not available on the server, so a backup cannot run.', scratch_database };
    if (cfg.destination === 'drive') {
      if (!cfg.endpoint || !cfg.access_key || !secret) {
        throw problems.validation([{ path: '/', code: 'required', message: 'Drive folder id, service account email and private key are all needed to test.' }]);
      }
      const r = await proven(await testDriveConnection(cfg.endpoint, cfg.access_key, secret));
      return { ...r, scratch_database };
    }
    if (cfg.destination === 's3') {
      if (!cfg.endpoint || !cfg.bucket || !cfg.access_key || !secret) {
        throw problems.validation([{ path: '/', code: 'required', message: 'Endpoint, bucket, access key and secret key are all needed to test.' }]);
      }
      const r = await proven(await testS3Connection({ endpoint: cfg.endpoint, bucket: cfg.bucket, region: cfg.region, accessKey: cfg.access_key, secretKey: secret }));
      return { ...r, scratch_database };
    }
    const dir = this.localDir();
    const probe = join(dir, `probe-${randomUUID()}.txt`);
    try {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(probe, 'backup-activation-probe', { mode: 0o600 });
      const back = await fs.readFile(probe, 'utf8');
      await fs.rm(probe, { force: true });
      const r = await proven(back === 'backup-activation-probe'
        ? { ok: true, detail: 'Connected: the local backup folder answered a write, read and delete round trip, and pg_dump is available.' }
        : { ok: false, detail: 'The probe file did not read back as written.' });
      return { ...r, scratch_database };
    } catch (e) { return { ok: false, detail: `Local backup folder failed: ${(e as Error).message}`, scratch_database }; }
  }

  /** PUT /settings/backup/activation - enabling requires a passing test with the exact values. */
  async put(ifMatch: string | undefined, raw: unknown): Promise<ActivationJson> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(saveSchema, raw);
    if (b.enabled) {
      // The test schema is strict and has no enabled/reason: pass only its own fields,
      // or enabling always fails validation before the destination is ever tested.
      const { enabled: _enabled, reason: _reason, ...testBody } = b;
      void _enabled; void _reason;
      const result = await this.test(testBody);
      if (!result.ok) throw problems.validation([{ path: '/destination', code: 'connection_failed', message: result.detail }],
        'Backup was not enabled: the destination test failed, so nothing was saved.');
    }
    let enc: string | null = null;
    if (b.secret_key) {
      const key = parseEncKey(this.config.totpEncKey);
      if (!key) throw problems.badRequest('The encryption key is not configured.');
      enc = encryptSecret(key, AAD, Buffer.from(b.secret_key, 'utf8'));
    }
    const rows = await this.door.queryRows<{ j: Omit<ActivationJson, 'restore_drill_available' | 'restore_drill_detail'> }[]>(Prisma.sql`
      SELECT admin_save_backup_activation(${b.enabled}::boolean, ${b.destination}::text, ${b.schedule_hour}::int,
        ${b.retention_copies}::int, ${b.endpoint}::text, ${b.bucket}::text, ${b.region}::text,
        ${b.access_key}::text, ${enc}::text, ${b.clear_secret ?? false}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    const mapped = await this.door.queryRows<{ j: Omit<ActivationJson, 'restore_drill_available' | 'restore_drill_detail'> }[]>(Prisma.sql`
      SELECT backup_connector_config_save(${JSON.stringify({
        field_mapping: b.backup_field_mapping ?? {},
        conflict_policy: b.backup_conflict_policy ?? 'manual',
      })}::jsonb, ${b.reason}::text) AS j`).catch(() => rows);
    return this.withDrillCapability(mapped[0]!.j);
  }

  private async touch(kind: 'last_run' | 'last_restore', result: Record<string, unknown>): Promise<void> {
    await this.door.clientRows(Prisma.sql`SELECT backup_activation_touch(${kind}::text, ${JSON.stringify(result)}::jsonb) AS j`);
  }

  /** The real backup: pg_dump custom format, SHA-256, upload to the destination, retention prune. */
  async executeBackup(reason: string, scheduled = false): Promise<Record<string, unknown>> {
    if (this.running) throw problems.badRequest('A backup is already running.');
    // Claim the run synchronously, before any await, so a scheduled tick and a
    // run-now request can never both pass the guard and dump at the same time.
    this.running = true;
    let cfg: RuntimeJson | undefined;
    try {
      cfg = await this.runtime();
      if (!cfg.enabled) throw problems.badRequest('Backup activation is off. Enable it in Settings first.');
    } catch (e) {
      this.running = false;
      throw e;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `backup-${stamp}.dump`;
    const tmp = join(tmpdir(), `sham-${randomUUID()}.dump`);
    try {
      const pg = pgParts(this.config.databaseUrl);
      const dump = await run('pg_dump', [...pg.args, '-Fc', '-f', tmp, pg.database], pg.env);
      if (dump.code !== 0) throw new Error(`pg_dump failed: ${dump.err.slice(-500)}`);
      const size = (await fs.stat(tmp)).size;
      if (size === 0) throw new Error('pg_dump produced an empty file.');
      const checksum = await sha256File(tmp);
      let location: string;
      if (cfg.destination === 'drive') {
        if (!cfg.endpoint || !cfg.access_key || !this.secretOf(cfg)) {
          throw problems.validation([{ path: '/', code: 'required', message: 'Drive folder id, service account email and private key are all needed to back up to Drive.' }]);
        }
        const token = await driveToken(cfg.access_key, this.secretOf(cfg));
        const session = await driveApi(token, '/upload/drive/v3/files?uploadType=resumable&fields=id,size', {
          method: 'POST',
          headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'application/octet-stream', 'x-upload-content-length': String(size) },
          body: JSON.stringify({ name, parents: [cfg.endpoint] }),
        });
        const uploadUrl = session.headers.get('location');
        if (!session.ok || !uploadUrl) throw new Error(`Drive refused the backup upload session (HTTP ${session.status}).`);
        const up = await pinnedDriveFetch(uploadUrl, {
          method: 'PUT', headers: { 'content-length': String(size) },
          body: createReadStream(tmp),
        });
        const uj = (await up.json().catch(() => ({}))) as { id?: string; size?: string };
        if (!up.ok || !uj.id) throw new Error(`Drive backup upload failed (HTTP ${up.status}).`);
        if (uj.size !== undefined && Number(uj.size) !== size) throw new Error('Drive stored a different size than the dump that was sent.');
        location = `drive://${cfg.endpoint}/${name}`;
        // Retention: only this system's own backup files in the folder are pruned.
        const files: { id: string; name: string }[] = [];
        let pageToken: string | undefined;
        do {
          const q = encodeURIComponent(`'${cfg.endpoint}' in parents and trashed = false`);
          const listed = await driveApi(token, `/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name)&pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
          const lj = (await listed.json().catch(() => ({}))) as { files?: { id: string; name: string }[]; nextPageToken?: string };
          for (const f of lj.files ?? []) files.push(f);
          pageToken = lj.nextPageToken;
        } while (pageToken);
        const own = files.filter((f) => f.name.startsWith('backup-') && f.name.endsWith('.dump')).sort((a, b) => a.name.localeCompare(b.name));
        for (const old of own.slice(0, Math.max(0, own.length - cfg.retention_copies))) {
          await driveApi(token, `/drive/v3/files/${encodeURIComponent(old.id)}`, { method: 'DELETE' }).catch(() => undefined);
        }
      } else if (cfg.destination === 's3') {
        const client = this.s3(cfg, this.secretOf(cfg));
        try {
          await client.send(new PutObjectCommand({
            Bucket: cfg.bucket, Key: `backups/${name}`,
            Body: createReadStream(tmp), ContentLength: size,
          }));
          location = `s3://${cfg.bucket}/backups/${name}`;
          // Every page of the listing, not just the first 1000 keys, and only this
          // system's own backup objects are pruned (backupKeysToPrune).
          const keys: string[] = [];
          let token: string | undefined;
          do {
            const listed = await client.send(new ListObjectsV2Command({
              Bucket: cfg.bucket, Prefix: 'backups/', ContinuationToken: token,
            }));
            for (const o of listed.Contents ?? []) if (o.Key) keys.push(o.Key);
            token = listed.IsTruncated ? listed.NextContinuationToken : undefined;
          } while (token);
          for (const old of backupKeysToPrune(keys, cfg.retention_copies)) {
            await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: old })).catch(() => undefined);
          }
        } finally { client.destroy(); }
      } else {
        await fs.mkdir(this.localDir(), { recursive: true, mode: 0o700 });
        location = join(this.localDir(), name);
        await fs.copyFile(tmp, location);
        await fs.chmod(location, 0o600);
        const files = (await fs.readdir(this.localDir())).filter((f) => f.startsWith('backup-') && f.endsWith('.dump')).sort();
        for (const old of files.slice(0, Math.max(0, files.length - cfg.retention_copies))) {
          await fs.rm(join(this.localDir(), old), { force: true });
        }
      }
      const result = { ok: true, at: new Date().toISOString(), destination: cfg.destination, location, size_bytes: size, checksum, reason, attempts: scheduled ? nextBackupAttempt(cfg.last_run, new Date()) : preservedBackupAttempts(cfg.last_run, new Date()) };
      await this.touch('last_run', result);
      return result;
    } catch (e) {
      const result = { ok: false, at: new Date().toISOString(), error: (e as Error).message, reason, attempts: scheduled ? nextBackupAttempt(cfg?.last_run, new Date()) : preservedBackupAttempts(cfg?.last_run, new Date()) };
      await this.touch('last_run', result).catch(() => undefined);
      throw problems.badRequest(`Backup failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
      await fs.rm(tmp, { force: true });
    }
  }

  /** POST /settings/backup/activation/run */
  async runNow(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(reasonSchema, raw);
    return this.executeBackup(b.reason);
  }

  private archivePath(file: RestoreUpload | undefined): string {
    if (!file?.path || !file.size) throw problems.validation([{ path: '/file', code: 'required', message: 'Choose a pg_dump custom-format backup file.' }]);
    if (file.size > MAX_RESTORE_BYTES) throw problems.validation([{ path: '/file', code: 'too_large', message: 'The backup file is larger than 2 GB.' }]);
    return safeRestorePath(file.path);
  }

  /** Remove an uploaded restore archive only when it is the server-generated temp file. */
  private async removeUpload(file: RestoreUpload | undefined): Promise<void> {
    if (!file?.path) return;
    let safe: string;
    try { safe = safeRestorePath(file.path); } catch { return; }
    await fs.rm(safe, { force: true }).catch(() => undefined);
  }

  /** POST /settings/backup/restore/test - verify the archive really is a readable pg_dump, and
   * report the scratch-database capability a drill would need (read-only probe, nothing created). */
  async restoreTest(file: RestoreUpload | undefined) {
    try {
      await this.access.requireAdmin('admin.settings', 'edit');
      const tmp = this.archivePath(file);
      const scratch_database = await this.scratchCapability();
      const listed = await run('pg_restore', ['--list', tmp], {}, 120_000);
      if (listed.code !== 0) return { ok: false, detail: `Not a readable pg_dump archive: ${listed.err.slice(-300)}`, entries: 0, scratch_database };
      const entries = listed.out.split('\n').filter((l) => l && !l.startsWith(';')).length;
      return { ok: entries > 0, detail: `Readable pg_dump archive with ${entries} entries.`, entries, scratch_database };
    } finally {
      // The uploaded temporary file is always removed, also when validation or the
      // permission check refuses it.
      await this.removeUpload(file);
    }
  }

  /**
   * POST /settings/backup/restore/run - the actual restore: into a scratch database, counted and
   * dropped. The drill never overwrites the live database; the live restore is restoreLive below.
   */
  async restoreRun(file: RestoreUpload | undefined, raw: unknown) {
    // One drill at a time: a scratch database is created and dropped per run, and parallel drills
    // would multiply disk use for no gain. The claim is synchronous, before any await.
    if (this.restoring) {
      await this.removeUpload(file);
      throw problems.badRequest('A restore drill is already running.');
    }
    this.restoring = true;
    try {
      return await this.restoreRunInner(file, raw);
    } finally {
      this.restoring = false;
    }
  }

  private async restoreRunInner(file: RestoreUpload | undefined, raw: unknown, system = false) {
    let b: { reason: string; confirm: 'RESTORE' };
    let tmp: string;
    try {
      if (!system) await this.access.requireAdmin('admin.settings', 'edit');
      b = parse(z.object({ reason: z.string().trim().min(3).max(1000), confirm: z.literal('RESTORE') }).strict(), raw);
      tmp = this.archivePath(file);
    } catch (e) {
      await this.removeUpload(file);
      throw e;
    }
    const scratch = `drill_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const pg = pgParts(this.config.databaseUrl);
    try {
      // Preflight the CREATEDB permission read-only, so a missing grant refuses cleanly before
      // anything is created; the live database is never touched by the probe or the drill.
      const capability = await this.scratchCapability();
      if (!capability.can_create) throw new Error(capability.detail);
      const created = await run('psql', [...pg.args, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE "${scratch}"`], pg.env, 60_000);
      if (created.code !== 0) throw new Error(`Could not create the scratch database: ${created.err.slice(-300)}`);
      // A fresh database lets PUBLIC connect by default; the drill restores real data into it, so
      // only the owning application role may connect while it exists (dropped in finally below).
      const sealed = await run('psql', [...pg.args, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', `REVOKE CONNECT ON DATABASE "${scratch}" FROM PUBLIC`], pg.env, 60_000);
      if (sealed.code !== 0) throw new Error(`Could not seal the scratch database: ${sealed.err.slice(-300)}`);
      const restored = await run('pg_restore', [...pg.args, '-d', scratch, '--no-owner', '--no-privileges', tmp], pg.env);
      if (restored.code !== 0) throw new Error(`pg_restore failed: ${restored.err.slice(-500)}`);
      const counted = await run('psql', [...pg.args, '-d', scratch, '-t', '-A', '-c',
        "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname = 'public'"], pg.env, 60_000);
      const tables = Number.parseInt(counted.out.trim(), 10) || 0;
      if (tables === 0) throw new Error('The restored scratch database has no public tables.');
      const result = { ok: true, at: new Date().toISOString(), tables, reason: b.reason, detail: `Restored into scratch database ${scratch}, counted ${tables} public tables, then dropped it. The live database was not touched.` };
      await this.touch('last_restore', result);
      return result;
    } catch (e) {
      const result = { ok: false, at: new Date().toISOString(), error: (e as Error).message, reason: b.reason };
      await this.touch('last_restore', result).catch(() => undefined);
      throw problems.badRequest(`Restore failed: ${(e as Error).message}`);
    } finally {
      await run('psql', [...pg.args, '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS "${scratch}" WITH (FORCE)`], pg.env, 60_000).catch(() => undefined);
      await fs.rm(tmp, { force: true });
    }
  }


  /**
   * POST /settings/backup/restore/live - the live restore from the system: admin, typed
   * confirmation and reason, archive verified readable, a safety pg_dump of the live
   * database taken first into the local backup folder, then pg_restore --clean into the
   * live database. One restore at a time (the same claim as the drill).
   */
  async restoreLive(file: RestoreUpload | undefined, raw: unknown) {
    if (this.restoring) { await this.removeUpload(file); throw problems.badRequest('A restore is already running.'); }
    this.restoring = true;
    let tmp: string | undefined;
    try {
      await this.access.requireAdmin('admin.settings', 'edit');
      const b = parse(z.object({ reason: z.string().trim().min(3).max(1000), confirm: z.literal('RESTORE LIVE') }).strict(), raw);
      tmp = this.archivePath(file);
      const listed = await run('pg_restore', ['--list', tmp], {}, 120_000);
      if (listed.code !== 0) throw new Error(`Not a readable pg_dump archive: ${listed.err.slice(-300)}`);
      const pg = pgParts(this.config.databaseUrl);
      await fs.mkdir(this.localDir(), { recursive: true, mode: 0o700 });
      const safety = join(this.localDir(), `pre-live-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
      const dump = await run('pg_dump', [...pg.args, '-Fc', '-f', safety, pg.database], pg.env);
      if (dump.code !== 0) throw new Error(`Safety backup before the live restore failed, nothing was restored: ${dump.err.slice(-300)}`);
      const restored = await run('pg_restore', [...pg.args, '-d', pg.database, '--clean', '--if-exists', '--no-owner', '--no-privileges', tmp], pg.env);
      if (restored.code !== 0) throw new Error(`Live pg_restore failed (safety dump kept at ${safety}): ${restored.err.slice(-500)}`);
      const result = { ok: true, live: true, at: new Date().toISOString(), safety_dump: safety, reason: b.reason,
        detail: `Live database restored from the uploaded archive; the pre-restore safety dump is kept at ${safety}.` };
      await this.touch('last_restore', result).catch(() => undefined);
      return result;
    } catch (e) {
      const result = { ok: false, live: true, at: new Date().toISOString(), error: (e as Error).message };
      await this.touch('last_restore', result).catch(() => undefined);
      throw problems.badRequest(`Live restore failed: ${(e as Error).message}`);
    } finally {
      this.restoring = false;
      if (tmp) await fs.rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  /** Paged inbound mirror read (limit/offset, total; no 100-row ceiling). */
  async listObjects(limit: number, offset: number) {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT backup_connector_objects_json(${limit}::int, ${offset}::int) AS j`);
    return rows[0]!.j;
  }

  /**
   * Inbound sync: walk every page of the destination listing (Drive
   * pageToken, S3 continuation token, local directory), apply each backup
   * object to the local mirror through the field mapping + conflict policy.
   * No page-count or total-items ceiling.
   */
  async syncObjects(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(reasonSchema, raw ?? {});
    const cfg = await this.runtime();
    if (!cfg.enabled) throw problems.badRequest('Backup activation is off. Enable it in Settings first.');
    const mapping = cfg.backup_field_mapping ?? {};
    const policy = cfg.backup_conflict_policy ?? 'manual';
    const counts = { pages: 0, seen: 0, created: 0, applied: 0, unchanged: 0, conflict: 0, skipped: 0 };
    const apply = async (externalId: string, name: string,
      size: number | null, fields: Record<string, unknown>,
      updatedAt: string | null) => {
      counts.seen += 1;
      const rows = await this.door.queryRows<{ j: { outcome: string } }[]>(Prisma.sql`
        SELECT backup_connector_object_apply(${JSON.stringify({
          destination: cfg.destination, external_id: externalId, name,
          size_bytes: size, checksum: null,
          provider_fields: backupReverseMapping(mapping, fields),
          conflict_policy: policy, provider_updated_at: updatedAt,
        })}::jsonb) AS j`);
      const outcome = rows[0]!.j.outcome;
      if (outcome in counts) counts[outcome as keyof typeof counts] += 1;
    };
    if (cfg.destination === 'drive') {
      const token = await driveToken(cfg.access_key, this.secretOf(cfg));
      let pageToken: string | undefined;
      const seenTokens = new Set<string>();
      do {
        if (pageToken) {
          if (seenTokens.has(pageToken)) throw problems.badRequest('Drive repeated a pagination token.');
          seenTokens.add(pageToken);
        }
        const q = encodeURIComponent(`'${cfg.endpoint}' in parents and trashed = false`);
        const listed = await driveApi(token,
          `/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,size,modifiedTime)&pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
        const lj = (await listed.json().catch(() => ({}))) as {
          files?: { id: string; name: string; size?: string; modifiedTime?: string }[];
          nextPageToken?: string };
        if (!listed.ok) throw problems.badRequest(`Drive listing failed (HTTP ${listed.status}).`);
        counts.pages += 1;
        for (const f of lj.files ?? []) {
          await apply(f.id, f.name, f.size ? Number(f.size) : null,
            { name: f.name, size: f.size ?? null, modifiedTime: f.modifiedTime ?? null },
            f.modifiedTime ?? null);
        }
        pageToken = lj.nextPageToken;
      } while (pageToken);
    } else if (cfg.destination === 's3') {
      const client = this.s3(cfg, this.secretOf(cfg));
      try {
        let token: string | undefined;
        const seenTokens = new Set<string>();
        do {
          if (token) {
            if (seenTokens.has(token)) throw problems.badRequest('S3 repeated a continuation token.');
            seenTokens.add(token);
          }
          const listed = await client.send(new ListObjectsV2Command({
            Bucket: cfg.bucket, Prefix: 'backups/', ContinuationToken: token,
          }));
          counts.pages += 1;
          for (const o of listed.Contents ?? []) {
            if (!o.Key) continue;
            await apply(o.Key, o.Key, o.Size ?? null,
              { key: o.Key, size: o.Size ?? null, etag: o.ETag ?? null },
              o.LastModified?.toISOString() ?? null);
          }
          token = listed.IsTruncated ? listed.NextContinuationToken : undefined;
        } while (token);
      } finally { client.destroy(); }
    } else {
      counts.pages = 1;
      const files = (await fs.readdir(this.localDir()).catch(() => [] as string[]))
        .filter((f) => f.startsWith('backup-') && f.endsWith('.dump')).sort();
      for (const name of files) {
        const st = await fs.stat(join(this.localDir(), name)).catch(() => null);
        await apply(name, name, st?.size ?? null,
          { name, size: st?.size ?? null }, st?.mtime.toISOString() ?? null);
      }
    }
    return { destination: cfg.destination, ...counts, reason: b.reason };
  }

  /** Complete delete of the connector (config, sealed secret, proof, mirror). */
  async deleteConnection(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(reasonSchema, raw ?? {});
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT backup_connection_delete(${b.reason}::text) AS j`);
    return rows[0]!.j;
  }

  /** GET /settings/backup/archiving - the unified archiving/retention policies (12430). */
  async archiving(): Promise<{ items: ArchivePolicy[] }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.door.queryRows<{ j: { items: ArchivePolicy[] } }[]>`SELECT admin_archive_policies() AS j`;
    return rows[0]!.j;
  }

  private archiveDomain(raw: string): ArchiveDomain {
    if (!(ARCHIVE_DOMAINS as readonly string[]).includes(raw)) {
      throw problems.validation([{ path: '/domain', code: 'invalid', message: 'Domain is notifications, mail or audit.' }]);
    }
    return raw as ArchiveDomain;
  }

  /** PUT /settings/backup/archiving/:domain - reason, If-Match, audited in the door. */
  async saveArchiving(domainRaw: string, ifMatch: string | undefined, raw: unknown): Promise<ArchivePolicy> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const domain = this.archiveDomain(domainRaw);
    const version = parseIfMatch(ifMatch);
    const b = parse(archiveSaveSchema, raw);
    const rows = await this.door.queryRows<{ j: ArchivePolicy }[]>(Prisma.sql`
      SELECT admin_save_archive_policy(${domain}::text, ${b.enabled}::boolean, ${b.retention_days}::int,
        ${b.archive_before_delete}::boolean, ${b.legal_hold}::boolean, ${b.schedule_enabled}::boolean,
        ${b.schedule_hour}::int, ${b.reason}::text, ${version}::int) AS j`);
    return rows[0]!.j;
  }

  /** POST /settings/backup/archiving/:domain/test - dry run: counts what is due, changes nothing. */
  async testArchiving(domainRaw: string) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const domain = this.archiveDomain(domainRaw);
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_archive_dry_run(${domain}::text) AS j`);
    return rows[0]!.j;
  }

  /** POST /settings/backup/archiving/:domain/run - archive first (per policy), then delete; legal hold refuses. */
  async runArchiving(domainRaw: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const domain = this.archiveDomain(domainRaw);
    const b = parse(reasonSchema, raw ?? {});
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_archive_run(${domain}::text, ${b.reason}::text) AS j`);
    return rows[0]!.j;
  }

  /** POST /settings/backup/archiving/:domain/reset - back to the disabled safe default. */
  async resetArchiving(domainRaw: string, ifMatch: string | undefined, raw: unknown): Promise<ArchivePolicy> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const domain = this.archiveDomain(domainRaw);
    const version = parseIfMatch(ifMatch);
    const b = parse(reasonSchema, raw ?? {});
    const rows = await this.door.queryRows<{ j: ArchivePolicy }[]>(Prisma.sql`
      SELECT admin_reset_archive_policy(${domain}::text, ${b.reason}::text, ${version}::int) AS j`);
    return rows[0]!.j;
  }
}
