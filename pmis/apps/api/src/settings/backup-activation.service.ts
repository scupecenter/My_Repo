import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { createHash, createSign, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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
import { latestBackupRun, nextBackupAttempt, preservedBackupAttempts, screenBackupDue } from './backup-schedule';

const backupLog = new Logger('BackupActivation');
/** Best-effort cleanup/recording failures are logged, never swallowed. */
function logBestEffort(context: string): (e: Error) => undefined {
  return (e: Error) => { backupLog.warn(`${context}: ${e.message}`); return undefined; };
}
function isMissing(e: unknown): boolean {
  return (e as NodeJS.ErrnoException)?.code === 'ENOENT';
}
/** Optional text file: a missing file is empty; any other failure is logged. */
async function readOptionalText(path: string, context: string): Promise<string> {
  try { return await fs.readFile(path, 'utf8'); } catch (e) {
    if (!isMissing(e)) backupLog.warn(`${context}: ${(e as Error).message}`);
    return '';
  }
}

const saveSchema = z.object({
  enabled: z.boolean(),
  destination: z.enum(['local', 's3', 'drive']).default('local'),
  schedule_hour: z.number().int().min(0).max(23).default(2),
  retention_copies: z.number().int().min(1).max(365).default(14),
  ...s3ConnectionFields,
  // Overrides the S3 field above: for Drive this seals the service-account
  // private key (a PEM, far longer than an S3 secret).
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
  // Screen provisioning (999952): pgBackRest point-in-time backup and the
  // restic stored-files backup, prepared/activated/scheduled only here.
  pitr_enabled: z.boolean().default(false),
  pitr_repo1: z.string().max(500).default(''),
  pitr_repo2: z.string().max(500).default(''),
  pitr_weekly_repo: z.string().max(500).default(''),
  pitr_monthly_repo: z.string().max(500).default(''),
  pitr_s3_access_key: z.string().max(200).default(''),
  pitr_s3_secret_key: z.string().max(500).optional(),
  pitr_clear_s3_secret: z.boolean().optional(),
  // One mandatory host fingerprint per SFTP repository (keys '1'..'4'):
  // a repository without its own pinned fingerprint is refused.
  pitr_sftp_host_fingerprints: z.record(z.string(), z.string().trim().max(100))
    .refine((m) => Object.keys(m).every((k) => ['1', '2', '3', '4'].includes(k)),
      'fingerprints are keyed by repository 1 to 4').default({}),
  files_enabled: z.boolean().default(false),
  files_repository: z.string().max(500).default(''),
  files_password: z.string().max(500).optional(),
  files_clear_password: z.boolean().optional(),
  files_s3_access_key: z.string().max(200).default(''),
  files_s3_secret_key: z.string().max(500).optional(),
  files_clear_s3_secret: z.boolean().optional(),
  files_sftp_host_fingerprint: z.string().max(100).default(''),
}).strict();
const testSchema = saveSchema.omit({ reason: true }).extend({ enabled: z.boolean().default(true) });
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
/** Archiving/retention (12430): one policy per domain, disabled by default. */
export const ARCHIVE_DOMAINS = ['notifications', 'mail', 'audit'] as const;
export type ArchiveDomain = (typeof ARCHIVE_DOMAINS)[number];
// Archive defaults and floors live in the database door (12430), the one
// place that enforces them; no second copy is kept here.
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

/** fsync a directory so a rename/unlink inside it survives a crash. */
async function fsyncDir(dir: string): Promise<void> {
  const handle = await fs.open(dir, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

async function fsyncFile(path: string): Promise<void> {
  const handle = await fs.open(path, 'r+');
  try { await handle.sync(); } finally { await handle.close(); }
}

/**
 * Stream a download to disk and resolve only after the sink has finished
 * and been fsynced. pipeline() propagates an error from either side, so a
 * truncated Drive/S3 download rejects instead of looking complete, and the
 * partial file is removed.
 */
export async function streamToFile(source: Readable, path: string): Promise<void> {
  try {
    await pipeline(source, createWriteStream(path, { mode: 0o600 }));
    await fsyncFile(path);
  } catch (e) {
    await fs.rm(path, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
    throw e;
  }
}

/** Copy via a temp file in the destination folder + fsync + rename: the
 * final name only ever appears complete, never as a partial copy. */
export async function copyFileAtomic(source: string, dest: string): Promise<void> {
  const tmp = join(dirname(dest), `.${basename(dest)}.${randomUUID()}.tmp`);
  try {
    await fs.copyFile(source, tmp);
    await fs.chmod(tmp, 0o600);
    await fsyncFile(tmp);
    await fs.rename(tmp, dest);
    await fsyncDir(dirname(dest));
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
    throw e;
  }
}

/** Write via temp + fsync + rename + directory fsync, same guarantee. */
async function writeFileAtomic(path: string, content: string, mode = 0o600): Promise<void> {
  const tmp = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  try {
    const handle = await fs.open(tmp, 'wx', mode);
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally { await handle.close(); }
    await fs.chmod(tmp, mode);
    await fs.rename(tmp, path);
    await fsyncDir(dirname(path));
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
    throw e;
  }
}

/**
 * The SFTP identity key pair: an existing private key is validated with
 * ssh-keygen -y and its public half re-derived when missing or mismatched;
 * a missing/invalid key is generated into temp files, validated, fsynced
 * and renamed into place (public first, private last as the commit
 * marker), so a partial or corrupt key is never trusted on the next run.
 * Returns the public key line.
 */
export async function ensureSftpKeyPair(sshDir: string, keyName: string, comment: string): Promise<string> {
  const key = join(sshDir, keyName);
  for (const path of [key, `${key}.pub`]) {
    const st = await fs.lstat(path).catch((e: Error) => { if (isMissing(e)) return null; throw e; });
    if (st?.isSymbolicLink()) throw new Error(`the SFTP key ${path} is a symbolic link; refusing`);
  }
  const derive = async (path: string): Promise<string> => {
    const r = await run('ssh-keygen', ['-y', '-f', path], {}, 30_000)
      .catch((e: Error) => ({ code: 1, out: '', err: e.message }));
    if (r.code !== 0) return '';
    const [type, blob] = r.out.trim().split(/\s+/);
    return type && blob ? `${type} ${blob}` : '';
  };
  const existing = await derive(key);
  if (existing) {
    const pub = (await readOptionalText(`${key}.pub`, 'SFTP public key read failed')).trim();
    const [type, blob] = pub.split(/\s+/);
    if (`${type} ${blob}` !== existing) {
      await writeFileAtomic(`${key}.pub`, `${existing} ${comment}\n`, 0o644);
    }
    await fs.chmod(key, 0o600);
    return (await fs.readFile(`${key}.pub`, 'utf8')).trim();
  }
  const tmp = join(sshDir, `.${keyName}.${randomUUID()}.tmp`);
  try {
    const gen = await run('ssh-keygen', ['-t', 'ed25519', '-N', '', '-f', tmp,
      '-C', comment], {}, 60_000);
    if (gen.code !== 0) throw new Error(`SSH key generation failed: ${(gen.err || gen.out).slice(-300)}`);
    const derived = await derive(tmp);
    const pub = (await fs.readFile(`${tmp}.pub`, 'utf8')).trim();
    const [type, blob] = pub.split(/\s+/);
    if (!derived || `${type} ${blob}` !== derived) {
      throw new Error('SSH key generation produced an invalid key pair; refusing it');
    }
    await fs.chmod(tmp, 0o600);
    await fs.chmod(`${tmp}.pub`, 0o644);
    await fsyncFile(tmp);
    await fsyncFile(`${tmp}.pub`);
    await fs.rename(`${tmp}.pub`, `${key}.pub`);
    await fs.rename(tmp, key);
    await fsyncDir(sshDir);
    return pub;
  } finally {
    await fs.rm(tmp, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
    await fs.rm(`${tmp}.pub`, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
  }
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
  pitr_enabled: boolean; pitr_repo1: string; pitr_repo2: string;
  pitr_weekly_repo: string; pitr_monthly_repo: string;
  pitr_s3_access_key: string; pitr_has_s3_secret: boolean;
  pitr_sftp_host_fingerprints: Record<string, string>;
  pitr_provisioned: Record<string, unknown> | null;
  last_pitr_run: Record<string, unknown> | null;
  files_enabled: boolean; files_repository: string;
  files_s3_access_key: string; files_has_password: boolean; files_has_s3_secret: boolean;
  files_sftp_host_fingerprint: string;
  files_provisioned: Record<string, unknown> | null;
  last_files_run: Record<string, unknown> | null;
}
interface RuntimeJson extends Omit<ActivationJson, 'has_secret' | 'pitr_has_s3_secret' | 'files_has_password' | 'files_has_s3_secret' | 'version' | 'updated_at' | 'updated_by' | 'restore_drill_available' | 'restore_drill_detail'> {
  secret_enc: string; pitr_s3_secret_enc: string;
  files_password_enc: string; files_s3_secret_enc: string;
}

/** Repository specification entered on the screen: an absolute path, an
 * sftp: target in another building, or an s3: endpoint/bucket. The root
 * provisioning helper re-validates the same shapes before it acts. */
export function validRepoSpec(spec: string): boolean {
  if (!spec || spec.includes('..')) return false;
  return /^\/[A-Za-z0-9._/-]+$/.test(spec)
    || /^sftp:[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:\/[A-Za-z0-9._/-]+$/.test(spec)
    || /^s3:https?:\/\/[A-Za-z0-9.-]+(:[0-9]+)?\/[a-z0-9][a-z0-9.-]{2,62}$/.test(spec);
}

/** Which pgBackRest copies the one scheduler takes today: the daily full
 * backup always, the weekly copy on Sunday and the monthly copy on day 1,
 * when those repositories were entered on the screen. */
export function pitrModesFor(cfg: { pitr_weekly_repo: string; pitr_monthly_repo: string }, now: Date): string[] {
  const modes = ['full'];
  if (cfg.pitr_weekly_repo && now.getDay() === 0) modes.push('weekly');
  if (cfg.pitr_monthly_repo && now.getDate() === 1) modes.push('monthly');
  return modes;
}

const UNSAFE_REPO_ROOTS = ['/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/boot',
  '/dev', '/proc', '/sys', '/run', '/root', '/var/lib/postgresql', '/etc/pgbackrest'];

/** A local repository must never be a system directory or one of the live
 * data directories it backs up: provisioning changes ownership there. */
export function unsafeLocalRepoPath(spec: string, protectedPaths: string[] = []): boolean {
  if (!spec.startsWith('/')) return false;
  const path = resolve(spec);
  if (path === '/') return true;
  // Both directions: a repository inside a live/system directory, and a
  // repository that contains one (provisioning would change the ownership
  // of a parent of live data), are equally refused.
  return [...UNSAFE_REPO_ROOTS, ...protectedPaths].some((root) => {
    const r = resolve(root);
    return path === r || path.startsWith(r + sep) || r.startsWith(path + sep);
  });
}

const FINGERPRINT_RE = /^SHA256:[A-Za-z0-9+/=]{20,80}$/;

/** A full copy (pg_dump, pgBackRest, restic, pg_restore) may run for hours on
 * a large installation; the timeout must never kill a healthy full backup. */
const FULL_COPY_TIMEOUT_MS = 6 * 60 * 60_000;

export function parseSftpRepo(spec: string): { user: string; host: string; path: string } | null {
  const m = /^sftp:([A-Za-z0-9._-]+)@([A-Za-z0-9.-]+):(\/[A-Za-z0-9._/-]+)$/.exec(spec);
  return m ? { user: m[1]!, host: m[2]!, path: m[3]! } : null;
}

/** OpenSSH SHA256 fingerprint of one known_hosts/keyscan line. */
export function sshHostFingerprint(line: string): string {
  const parts = line.trim().split(/\s+/);
  const blob = parts[2] ?? '';
  if (!/^(ssh-|ecdsa-|sk-)/.test(parts[1] ?? '') || !/^[A-Za-z0-9+/]+={0,2}$/.test(blob)) return '';
  const digest = createHash('sha256').update(Buffer.from(blob, 'base64')).digest('base64');
  return `SHA256:${digest.replace(/=+$/, '')}`;
}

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
  const [a = 0, b = 0] = ip.split('.').map(Number);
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
      void (async () => {
        try {
          let text = '';
          if (init.sinkPath) {
            // Resolve only after the sink finished and fsynced; a stream
            // error on either side rejects and removes the partial file.
            await streamToFile(res, init.sinkPath);
            const declared = Number(res.headers['content-length']);
            if (Number.isFinite(declared) && declared >= 0
              && (await fs.stat(init.sinkPath)).size !== declared) {
              await fs.rm(init.sinkPath, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
              throw new Error('Drive download was truncated (size mismatch).');
            }
          } else {
            const chunks: Buffer[] = [];
            for await (const chunk of res) chunks.push(chunk as Buffer);
            text = Buffer.concat(chunks).toString('utf8');
          }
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
        } catch (e) { reject(e); }
      })();
    });
    req.on('timeout', () => req.destroy(new Error('Drive request timed out.')));
    req.on('error', reject);
    if (bodyText !== null) req.end(bodyText);
    else if (init.body) {
      const body = init.body as NodeJS.ReadableStream;
      body.on('error', (e: Error) => req.destroy(e));
      body.pipe(req);
    }
    else req.end();
  });
}
async function driveToken(email: string, privateKeyPem: string): Promise<string> {
  const r = await pinnedDriveFetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: driveJwt(email, privateKeyPem) }),
  });
  const j = await r.json().catch((e: Error) => { backupLog.warn(`Drive response was not JSON: ${e.message}`); return {}; }) as { access_token?: string; error_description?: string };
  if (!r.ok || !j.access_token) throw new Error(`Drive sign-in failed: ${j.error_description ?? r.status}`);
  return j.access_token;
}
async function driveApi(token: string, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<PinnedResponse> {
  return pinnedDriveFetch(`https://www.googleapis.com${path}`, {
    ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}
/** Multipart probe body for the Drive test. The boundary is a neutral
 * random token: nothing internal is ever sent to the provider. */
export function driveProbeBody(folderId: string): { boundary: string; body: string } {
  const boundary = `backup-${randomUUID()}`;
  const body = `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: 'backup-activation-probe.txt', parents: [folderId] })}\r\n--${boundary}\r\ncontent-type: text/plain\r\n\r\nbackup-activation-probe\r\n--${boundary}--`;
  return { boundary, body };
}

/** Real Drive round trip: folder readable, probe file created in it, read back, deleted. */
async function testDriveConnection(folderId: string, email: string, privateKeyPem: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const token = await driveToken(email, privateKeyPem);
    const meta = await driveApi(token, `/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,capabilities(canAddChildren)`);
    const mj = await meta.json().catch((e: Error) => { backupLog.warn(`Drive response was not JSON: ${e.message}`); return {}; }) as { mimeType?: string; capabilities?: { canAddChildren?: boolean }; error?: { message?: string } };
    if (!meta.ok) return { ok: false, detail: `Drive folder check failed: ${mj.error?.message ?? meta.status}` };
    if (mj.mimeType !== 'application/vnd.google-apps.folder' || mj.capabilities?.canAddChildren !== true)
      return { ok: false, detail: 'The Drive id is not a folder this service account may add files to. Share the folder with the service account email.' };
    const { boundary, body } = driveProbeBody(folderId);
    const up = await driveApi(token, '/upload/drive/v3/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body,
    });
    const uj = await up.json().catch((e: Error) => { backupLog.warn(`Drive response was not JSON: ${e.message}`); return {}; }) as { id?: string; error?: { message?: string } };
    if (!up.ok || !uj.id) return { ok: false, detail: `Drive probe upload failed: ${uj.error?.message ?? up.status}` };
    // Read the probe back and compare it, then delete it and verify the
    // delete: a test that never reads back or silently leaves the probe
    // behind proves nothing about the destination.
    let failure = '';
    try {
      const back = await driveApi(token, `/drive/v3/files/${encodeURIComponent(uj.id)}?alt=media`);
      const content = await back.text().catch((e: Error) => { backupLog.warn(`Drive probe read-back failed: ${e.message}`); return ''; });
      if (!back.ok || content !== 'backup-activation-probe') {
        failure = `Drive probe did not read back as written (HTTP ${back.status}).`;
      }
    } catch (e) { failure = `Drive probe read-back failed: ${(e as Error).message}`; }
    const del = await driveApi(token, `/drive/v3/files/${encodeURIComponent(uj.id)}`, { method: 'DELETE' })
      .catch((e: Error) => ({ ok: false, status: 0, detail: e.message }));
    if (!del.ok) {
      return { ok: false, detail: `${failure ? `${failure} ` : ''}Drive probe delete failed (HTTP ${del.status}); the probe file was left in the folder.` };
    }
    if (failure) return { ok: false, detail: failure };
    return { ok: true, detail: 'Connected: the Drive folder answered a write, read-back and delete round trip with the sealed service-account key, and pg_dump is available.' };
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
 * pg_dump backup now; the scheduler runs it daily at the chosen hour. The same screen also
 * prepares, activates and schedules the pgBackRest point-in-time backup (through the root
 * provisioning helper the installer places beside a path unit; the admin edits no server
 * file and enables no timer) and the restic stored-files backup (run here, sealed password).
 * Restore is actual: an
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
    await this.tickPitrCheck();
    await this.tickArchiving();
  }

  private async tickBackup(): Promise<void> {
    try {
      const cfg = await this.runtime();
      if (this.running) return;
      // Point 28: catch-up at/after the hour, once a day on success; a failed
      // run retries after an hour, at most three attempts a day (backup-schedule).
      const runs = [
        ...(cfg.enabled ? [cfg.last_run] : []),
        ...(cfg.pitr_enabled ? [cfg.last_pitr_run] : []),
        ...(cfg.files_enabled ? [cfg.last_files_run] : []),
      ];
      if (!screenBackupDue({ scheduleHour: cfg.schedule_hour, runs, now: new Date() })) return;
      await this.executeBackup('scheduled daily backup', true);
    } catch (e) { this.log.warn(`scheduled backup check failed: ${(e as Error).message}`); }
  }

  /**
   * Weekly automatic restore test (package 28, with #841): when activation is
   * on and the last restore record is at least 7 days old, download the newest
   * backup object from the destination and drill-restore it into a scratch
   * database. One at a time (the restoring claim); failure is recorded as
   * last_restore, never silent. This one scheduler also runs the screen
   * pgBackRest and restic copies; there is no second scheduler.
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
          const files = (await fs.readdir(this.localDir()).catch((e: Error) => { if (isMissing(e)) return [] as string[]; throw e; }))
            .filter((f) => f.startsWith('backup-') && f.endsWith('.dump')).sort();
          const newest = files[files.length - 1];
          if (!newest) return;
          await copyFileAtomic(join(this.localDir(), newest), tmp);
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
            await streamToFile(got.Body as Readable, tmp);
          } finally { client.destroy(); }
        } else {
          const token = await driveToken(cfg.access_key, this.secretOf(cfg));
          const q = encodeURIComponent(`'${cfg.endpoint}' in parents and trashed = false`);
          const listed = await driveApi(token,
            `/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1000&orderBy=name desc`);
          if (!listed.ok) throw new Error(`Drive listing failed (HTTP ${listed.status}).`);
          const lj = (await listed.json().catch((e: Error) => { backupLog.warn(`Drive response was not JSON: ${e.message}`); return {}; })) as {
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
        await fs.rm(tmp, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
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
      const rows = await this.door.clientRows<{ j: { items: ArchiveRuntimePolicy[] } }>`SELECT system_archive_policies() AS j`;
      const now = new Date();
      for (const policy of rows[0]!.j.items) {
        if (!archiveDue(policy, now)) continue;
        const attempt = `${policy.domain}:${localDateKey(now)}`;
        if (this.archiveAttempted.has(attempt)) continue;
        this.archiveAttempted.add(attempt);
        try {
          const run = await this.door.clientRows<{ j: Record<string, unknown> }>(Prisma.sql`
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
    const rows = await this.door.clientRows<{ j: RuntimeJson }>`SELECT backup_activation_runtime_json() AS j`;
    return rows[0]!.j;
  }
  private secretOf(cfg: RuntimeJson): string { return this.unseal(cfg.secret_enc); }
  private unseal(enc: string): string {
    if (!enc) return '';
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw problems.badRequest('The encryption key is not configured.');
    return decryptSecret(key, AAD, enc).toString('utf8');
  }
  private seal(value: string): string {
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw problems.badRequest('The encryption key is not configured.');
    return encryptSecret(key, AAD, Buffer.from(value, 'utf8'));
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

  /** The provisioning request folder beside the document store: the API
   * writes one JSON request, the root helper (backup-provision.py, woken by
   * its systemd path unit) validates and acts on it, and writes one JSON
   * result. No server file is edited by an admin and no timer exists. */
  private provisionDir(): string {
    // The one fixed place: beside the document store. The installer creates
    // exactly this folder and points the path unit at it; no environment
    // value moves it and nothing is guessed from other settings.
    return join(dirname(resolve(this.config.storage.localDir)), 'backup-provision');
  }

  /** Live directories a local repository must never contain or sit inside. */
  private protectedPaths(): string[] {
    return [this.config.storage.localDir, this.localDir(), this.provisionDir(),
      ...(this.config.anchorDir ? [this.config.anchorDir] : [])];
  }

  /** Canonical form of a local repository path: symlinks of the existing
   * part resolved, so a link into a live directory cannot hide. */
  private async canonicalLocalPath(spec: string): Promise<string> {
    let existing = resolve(spec);
    const rest: string[] = [];
    for (;;) {
      try {
        const real = await fs.realpath(existing);
        return rest.length ? join(real, ...rest.reverse()) : real;
      } catch {
        const parent = dirname(existing);
        if (parent === existing) return resolve(spec);
        rest.push(basename(existing));
        existing = parent;
      }
    }
  }

  private async localRepoProblem(spec: string): Promise<boolean> {
    if (!spec.startsWith('/')) return false;
    if (unsafeLocalRepoPath(spec, this.protectedPaths())) return true;
    return unsafeLocalRepoPath(await this.canonicalLocalPath(spec), this.protectedPaths());
  }
  private provisionChain: Promise<unknown> = Promise.resolve();
  private provisionRequest(body: Record<string, unknown>, timeoutMs = 30 * 60_000): Promise<Record<string, unknown>> {
    const run = () => this.provisionRequestInner(body, timeoutMs);
    const result = this.provisionChain.then(run, run);
    this.provisionChain = result.catch(logBestEffort('backup provisioning request failed'));
    return result;
  }
  private async provisionRequestInner(body: Record<string, unknown>, timeoutMs = 30 * 60_000): Promise<Record<string, unknown>> {
    const dir = this.provisionDir();
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const requestId = randomUUID();
    await writeFileAtomic(join(dir, 'request.json'),
      JSON.stringify({ ...body, request_id: requestId }));
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const raw = await readOptionalText(join(dir, 'result.json'), 'provision result read failed');
      if (raw) {
        try {
          const result = JSON.parse(raw) as Record<string, unknown>;
          if (result.request_id === requestId) return result;
        } catch { /* a half-written result is read again */ }
      }
      if (Date.now() > deadline) {
        // Never leave a request (it can carry an S3 secret) waiting for a
        // helper that may wake much later and act on stale values.
        await fs.rm(join(dir, 'request.json'), { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
        throw problems.badRequest('The backup provisioning helper did not answer. '
          + 'Check that the backup-provision path unit is running on the server, then save again.');
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  private pitrRepos(cfg: RuntimeJson): Record<string, string> {
    const repos: Record<string, string> = {};
    if (cfg.pitr_repo1) repos['1'] = cfg.pitr_repo1;
    if (cfg.pitr_repo2) repos['2'] = cfg.pitr_repo2;
    if (cfg.pitr_weekly_repo) repos['3'] = cfg.pitr_weekly_repo;
    if (cfg.pitr_monthly_repo) repos['4'] = cfg.pitr_monthly_repo;
    return repos;
  }
  /**
   * Prepare/activate pgBackRest from the screen values, or turn WAL
   * archiving off when the screen disabled it and it was on (or recorded
   * provisioned / disable-required) before. The outcome is recorded
   * before this returns or throws, and a failed recording is itself an
   * error: activation never proceeds on an unrecorded provision, and a
   * failed disable is recorded as disable_required so the next save or
   * the complete delete retries it instead of orphaning archiving.
   */
  private async applyPitr(cfg: RuntimeJson, wantEnabled: boolean, before: RuntimeJson): Promise<void> {
    if (wantEnabled) {
      const result = await this.provisionRequest({
        action: 'provision', repos: this.pitrRepos(cfg),
        s3_access_key: cfg.pitr_s3_access_key,
        s3_secret_key: this.unseal(cfg.pitr_s3_secret_enc),
        sftp_host_fingerprints: cfg.pitr_sftp_host_fingerprints ?? {},
        protected_paths: this.protectedPaths(),
      });
      await this.touch('pitr_provisioned', {
        ...result, disable_required: result.ok === true ? false
          : (result as { disable_required?: unknown }).disable_required === true,
        at: new Date().toISOString(),
      });
      if (result.ok !== true) {
        throw problems.validation([{ path: '/pitr_repo1', code: 'provision_failed',
          message: `Point-in-time backup was not prepared: ${String(result.detail ?? 'unknown error')}` }]);
      }
      return;
    }
    const wasOn = before.pitr_enabled
      || (before.pitr_provisioned as { provisioned?: unknown } | null)?.provisioned === true
      || (before.pitr_provisioned as { disable_required?: unknown } | null)?.disable_required === true;
    if (!wasOn) return;
    const result = await this.provisionRequest({ action: 'disable' });
    await this.touch('pitr_provisioned', {
      ...result, provisioned: false, disable_required: result.ok !== true,
      at: new Date().toISOString(),
    });
    if (result.ok !== true) {
      throw problems.validation([{ path: '/pitr_enabled', code: 'provision_failed',
        message: `Point-in-time backup was not disabled: ${String(result.detail ?? 'unknown error')}` }]);
    }
  }
  private lastPitrCheck = 0;
  /** Every 15 minutes the one scheduler asks the helper to check WAL
   * archiving and backup age; the helper writes the late alert itself. */
  private async tickPitrCheck(): Promise<void> {
    try {
      if (Date.now() - this.lastPitrCheck < 15 * 60_000) return;
      const cfg = await this.runtime();
      if (!cfg.pitr_enabled) return;
      this.lastPitrCheck = Date.now();
      const result = await this.provisionRequest({ action: 'check' }, 12 * 60_000);
      if (result.healthy !== true) {
        this.log.warn(`point-in-time backup check: ${String(result.detail ?? 'unhealthy')}`);
      }
    } catch (e) { this.log.warn(`point-in-time backup check failed: ${(e as Error).message}`); }
  }
  /** The stored-files backup: restic over the document store and the log
   * anchors, repository and sealed password from the screen, retention
   * 14 daily / 8 weekly / 12 monthly. The repository is created on the
   * first run with the screen password. */
  /** Prepare the SFTP identity for the stored-files repository from the
   * screen values: a key pair created once under the provisioning folder
   * and a known_hosts pinned to the mandatory screen fingerprint, written
   * only after the scanned host key matches it. The public key is returned
   * for the screen; installing it on the other building is the one step no
   * screen can do for the admin. */
  private async prepareFilesSftp(cfg: RuntimeJson): Promise<Record<string, unknown> | null> {
    const sftp = parseSftpRepo(cfg.files_repository);
    if (!sftp) return null;
    const home = join(this.provisionDir(), 'files-home');
    const sshDir = join(home, '.ssh');
    await fs.mkdir(sshDir, { recursive: true, mode: 0o700 });
    await fs.chmod(home, 0o700);
    await fs.chmod(sshDir, 0o700);
    const publicKey = await ensureSftpKeyPair(sshDir, 'id_ed25519', 'stored-files-backup');
    const scan = await run('ssh-keyscan', ['-T', '10', sftp.host], {}, 30_000);
    const lines = scan.out.split('\n').map((l) => l.trim()).filter(Boolean);
    if (scan.code !== 0 || !lines.length) {
      throw new Error(`could not read the SSH host key of ${sftp.host}`);
    }
    const wanted = cfg.files_sftp_host_fingerprint;
    if (!wanted || !FINGERPRINT_RE.test(wanted)) {
      throw new Error('the SFTP host key fingerprint is required for the stored-files repository: '
        + 'enter the SHA256 fingerprint of the other building on this screen first');
    }
    // Verify first: known_hosts is written only with the line whose
    // fingerprint matches the screen value, never before the check.
    const verified = lines.filter((l) => sshHostFingerprint(l) === wanted);
    if (!verified.length) {
      throw new Error('the SFTP host key fingerprint does not match the screen value');
    }
    const knownHosts = join(sshDir, 'known_hosts');
    const kept = (await readOptionalText(knownHosts, 'known_hosts read failed'))
      .split('\n').filter((l) => l && !l.startsWith(`${sftp.host} `));
    await writeFileAtomic(knownHosts, [...kept, ...verified].join('\n') + '\n');
    return { ok: true, provisioned: true, repository: cfg.files_repository,
             public_key: publicKey,
             host_fingerprint: wanted };
  }

  private async runFilesBackup(cfg: RuntimeJson): Promise<Record<string, unknown>> {
    const password = this.unseal(cfg.files_password_enc);
    if (!cfg.files_repository || !password) throw new Error('the stored-files repository and its password are needed');
    const env: NodeJS.ProcessEnv = { RESTIC_REPOSITORY: cfg.files_repository, RESTIC_PASSWORD: password };
    if (parseSftpRepo(cfg.files_repository)) {
      await this.prepareFilesSftp(cfg);
      env.HOME = join(this.provisionDir(), 'files-home');
    }
    if (cfg.files_repository.startsWith('s3:')) {
      env.AWS_ACCESS_KEY_ID = cfg.files_s3_access_key;
      env.AWS_SECRET_ACCESS_KEY = this.unseal(cfg.files_s3_secret_enc);
    }
    const sources = [this.config.storage.localDir];
    if (this.config.anchorDir) sources.push(this.config.anchorDir);
    const probe = await run('restic', ['cat', 'config'], env, 60_000)
      .catch((e: Error) => ({ code: 1, out: '', err: e.message }));
    if (probe.code !== 0) {
      const init = await run('restic', ['init'], env, 120_000);
      if (init.code !== 0) throw new Error(`restic repository could not be created: ${(init.err || init.out).slice(-300)}`);
    }
    const backup = await run('restic',
      ['backup', '--tag', 'files', '--tag', 'daily', '--json', ...sources], env, FULL_COPY_TIMEOUT_MS);
    if (backup.code !== 0) throw new Error(`restic backup failed: ${(backup.err || backup.out).slice(-300)}`);
    const forget = await run('restic',
      ['forget', '--tag', 'files', '--keep-daily', '14', '--keep-weekly', '8',
       '--keep-monthly', '12', '--prune'], env, FULL_COPY_TIMEOUT_MS);
    if (forget.code !== 0) throw new Error(`restic retention failed: ${(forget.err || forget.out).slice(-300)}`);
    const summary = backup.out.trim().split('\n').pop() ?? '{}';
    let files: number;
    try { files = Number((JSON.parse(summary) as { total_files_processed?: number }).total_files_processed ?? 0); }
    catch { files = 0; }
    return { ok: true, at: new Date().toISOString(), repository: cfg.files_repository,
             files, retention: '14d/8w/12m', paths: sources.length };
  }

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
      SELECT backup_drill_grant(${b.reason}::text) AS j`);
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
    const { secret_key: _sk, clear_secret: _cs, pitr_s3_secret_key: _ps,
      pitr_clear_s3_secret: _pc, files_password: _fp, files_clear_password: _fc,
      files_s3_secret_key: _fs, files_clear_s3_secret: _fcs, ...safe } = b;
    void _sk; void _cs; void _ps; void _pc; void _fp; void _fc; void _fs; void _fcs;
    return { cfg: { ...cur, ...safe, secret_enc: cur.secret_enc,
      pitr_s3_secret_enc: cur.pitr_s3_secret_enc,
      files_password_enc: cur.files_password_enc,
      files_s3_secret_enc: cur.files_s3_secret_enc }, secret };
  }

  /** Screen provisioning validation shared by test and save: repository
   * shapes, the sealed secrets an S3 repository needs, and the tools the
   * installer placed on the server. Returns a refusal detail or null. */
  private async provisionProblem(
    b: z.infer<typeof testSchema>, cfg: RuntimeJson): Promise<string | null> {
    if (b.pitr_enabled) {
      const repos = [b.pitr_repo1, b.pitr_repo2, b.pitr_weekly_repo, b.pitr_monthly_repo];
      if (!validRepoSpec(b.pitr_repo1)) {
        return 'Point-in-time backup needs repository 1: an absolute path, sftp:user@host:/path or s3:https://host/bucket.';
      }
      for (const spec of repos.slice(1)) {
        if (spec && !validRepoSpec(spec)) return `Invalid point-in-time repository: ${spec}`;
      }
      for (const spec of repos) {
        if (spec && await this.localRepoProblem(spec)) {
          return 'A point-in-time repository cannot be a system directory, a live data directory, or a parent of one.';
        }
      }
      for (const [index, spec] of repos.entries()) {
        if (!parseSftpRepo(spec)) continue;
        const fingerprint = b.pitr_sftp_host_fingerprints[String(index + 1) as '1' | '2' | '3' | '4'] ?? '';
        if (!FINGERPRINT_RE.test(fingerprint)) {
          return `Repository ${index + 1} is SFTP: its own host key fingerprint (SHA256:...) is required on this screen.`;
        }
      }
      if (repos.some((r) => r.startsWith('s3:'))
        && (!b.pitr_s3_access_key
          || !(b.pitr_s3_secret_key || (!b.pitr_clear_s3_secret && this.unseal(cfg.pitr_s3_secret_enc))))) {
        return 'An S3 point-in-time repository needs its access key and secret key on this screen.';
      }
      const tool = await run('pgbackrest', ['--version'], {}, 15_000)
        .catch((e: Error) => ({ code: 1, out: '', err: e.message }));
      if (tool.code !== 0) return 'pgBackRest is not available on the server, so point-in-time backup cannot be prepared.';
    }
    if (b.files_enabled) {
      if (!validRepoSpec(b.files_repository)) {
        return 'Stored-files backup needs a repository: an absolute path, sftp:user@host:/path or s3:https://host/bucket.';
      }
      if (await this.localRepoProblem(b.files_repository)) {
        return 'The stored-files repository cannot be a system directory, a live data directory, or a parent of one.';
      }
      if (parseSftpRepo(b.files_repository) && !FINGERPRINT_RE.test(b.files_sftp_host_fingerprint)) {
        return 'The stored-files repository is SFTP: its host key fingerprint (SHA256:...) is required on this screen.';
      }
      if (!(b.files_password || (!b.files_clear_password && this.unseal(cfg.files_password_enc)))) {
        return 'Stored-files backup needs its repository password on this screen (sealed, never shown).';
      }
      if (b.files_repository.startsWith('s3:')
        && (!b.files_s3_access_key
          || !(b.files_s3_secret_key || (!b.files_clear_s3_secret && this.unseal(cfg.files_s3_secret_enc))))) {
        return 'An S3 stored-files repository needs its access key and secret key on this screen.';
      }
      const tool = await run('restic', ['version'], {}, 15_000)
        .catch((e: Error) => ({ code: 1, out: '', err: e.message }));
      if (tool.code !== 0) return 'restic is not available on the server, so stored-files backup cannot run.';
    }
    return null;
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
          SELECT backup_connector_proof_save(${fingerprint}::text, ${expires}::timestamptz) AS j`);
        return { ...r, fingerprint, proof_expires_at: expires };
      }
      return { ...r, fingerprint };
    };
    const scratch_database = await this.scratchCapability();
    const provisionProblem = await this.provisionProblem(b, cfg);
    if (provisionProblem) return { ok: false, detail: provisionProblem, scratch_database };
    if (!b.enabled) {
      if (!b.pitr_enabled && !b.files_enabled) {
        return { ok: false, detail: 'Enable at least one backup copy on this screen first.', scratch_database };
      }
      return { ok: true, scratch_database,
        detail: 'The screen point-in-time / stored-files values are valid and their tools are available; saving prepares the server from them.' };
    }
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
    if (b.enabled || b.pitr_enabled || b.files_enabled) {
      // The test schema is strict and has no reason: pass only its own fields,
      // or enabling always fails validation before the destination is ever tested.
      const { reason: _reason, ...testBody } = b;
      void _reason;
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
    // One atomic save: destination, field mapping/conflict policy and the
    // provisioning values are written by one database function in one
    // transaction, so a failure anywhere saves nothing at all. The save is
    // staged with every copy disabled, the server side is prepared and
    // its outcome recorded, and only then is the requested activation
    // saved: the configuration is never enabled before provisioning and
    // its recording have both succeeded.
    const before = await this.runtime();
    const pitrSealed = b.pitr_s3_secret_key ? this.seal(b.pitr_s3_secret_key) : '';
    const pitrClear = b.pitr_clear_s3_secret ?? false;
    const saveAll = (enabled: boolean, pitrEnabled: boolean, filesEnabled: boolean, atVersion: number | null) =>
      this.door.queryRows<{ j: Omit<ActivationJson, 'restore_drill_available' | 'restore_drill_detail'> }[]>(Prisma.sql`
      SELECT backup_activation_save_all(${JSON.stringify({
        enabled, destination: b.destination, schedule_hour: b.schedule_hour,
        retention_copies: b.retention_copies, endpoint: b.endpoint, bucket: b.bucket,
        region: b.region, access_key: b.access_key, secret_enc: enc ?? '',
        clear_secret: b.clear_secret ?? false,
        field_mapping: b.backup_field_mapping ?? {},
        conflict_policy: b.backup_conflict_policy ?? 'manual',
        pitr_enabled: pitrEnabled, pitr_repo1: b.pitr_repo1, pitr_repo2: b.pitr_repo2,
        pitr_weekly_repo: b.pitr_weekly_repo, pitr_monthly_repo: b.pitr_monthly_repo,
        pitr_s3_access_key: b.pitr_s3_access_key,
        pitr_s3_secret_enc: pitrSealed,
        pitr_clear_s3_secret: pitrClear,
        pitr_sftp_host_fingerprints: b.pitr_sftp_host_fingerprints,
        files_enabled: filesEnabled, files_repository: b.files_repository,
        files_password_enc: b.files_password ? this.seal(b.files_password) : '',
        files_clear_password: b.files_clear_password ?? false,
        files_s3_access_key: b.files_s3_access_key,
        files_s3_secret_enc: b.files_s3_secret_key ? this.seal(b.files_s3_secret_key) : '',
        files_clear_s3_secret: b.files_clear_s3_secret ?? false,
        files_sftp_host_fingerprint: b.files_sftp_host_fingerprint,
      })}::jsonb, ${b.reason}::text, ${atVersion}::int) AS j`);
    const staged = await saveAll(false, false, false, version);
    const stagedVersion = staged[0]!.j.version;
    // Prepare/activate (or disable) pgBackRest and the stored-files SFTP
    // identity from these staged values. Any failure leaves every copy
    // disabled in the saved configuration (its values and sealed secrets
    // stay for the next attempt), turns WAL archiving back off when this
    // save may have started it, and records that outcome - including
    // disable_required when the disable itself failed - before the save
    // is refused with the real detail, never silently half-on.
    let pitrMayBeOn = false;
    try {
      pitrMayBeOn = b.pitr_enabled;
      await this.applyPitr(await this.runtime(), b.pitr_enabled, before);
      const cfg = await this.runtime();
      if (b.files_enabled) {
        const prepared = await this.prepareFilesSftp(cfg);
        await this.touch('files_provisioned', {
          ...(prepared ?? { ok: true, provisioned: true, repository: cfg.files_repository }),
          at: new Date().toISOString(),
        });
      } else if (before.files_enabled
        || (before.files_provisioned as { provisioned?: unknown } | null)?.provisioned === true) {
        await this.touch('files_provisioned',
          { ok: true, provisioned: false, at: new Date().toISOString() });
      }
      if (b.enabled || b.pitr_enabled || b.files_enabled) {
        await saveAll(b.enabled, b.pitr_enabled, b.files_enabled, stagedVersion);
      }
    } catch (e) {
      if (pitrMayBeOn) {
        const disabled = await this.provisionRequest({ action: 'disable' })
          .catch((disableError: Error) => ({ ok: false, detail: disableError.message }));
        await this.touch('pitr_provisioned', {
          ...disabled, provisioned: false,
          disable_required: disabled.ok !== true,
          provision_detail: (e as Error).message,
          at: new Date().toISOString(),
        }).catch((recordError: Error) => {
          throw problems.badRequest(`${(e as Error).message} Recording the `
            + `point-in-time outcome also failed: ${recordError.message}`);
        });
      }
      throw e;
    }
    const fresh = await this.door.queryRows<{ j: Omit<ActivationJson, 'restore_drill_available' | 'restore_drill_detail'> }[]>`SELECT backup_activation_json() AS j`;
    return this.withDrillCapability(fresh[0]!.j);
  }

  private async touch(kind: 'last_run' | 'last_restore' | 'last_pitr_run' | 'last_files_run' | 'pitr_provisioned' | 'files_provisioned', result: Record<string, unknown>): Promise<void> {
    await this.door.clientRows(Prisma.sql`SELECT backup_activation_touch(${kind}::text, ${JSON.stringify(result)}::jsonb) AS j`);
  }

  /** The real backup: pg_dump custom format, SHA-256, upload to the destination, retention prune. */
  async executeBackup(reason: string, scheduled = false): Promise<Record<string, unknown>> {
    if (this.running) throw problems.badRequest('A backup is already running.');
    // Claim the run synchronously, before any await, so a scheduled tick and a
    // run-now request can never both pass the guard and dump at the same time.
    this.running = true;
    let cfg: RuntimeJson | undefined;
    let attempts: number;
    try {
      cfg = await this.runtime();
      if (!cfg.enabled && !cfg.pitr_enabled && !cfg.files_enabled) {
        throw problems.badRequest('Backup activation is off. Enable it in Settings first.');
      }
      const latest = latestBackupRun([
        ...(cfg.enabled ? [cfg.last_run] : []),
        ...(cfg.pitr_enabled ? [cfg.last_pitr_run] : []),
        ...(cfg.files_enabled ? [cfg.last_files_run] : []),
      ]);
      attempts = scheduled ? nextBackupAttempt(latest, new Date())
        : preservedBackupAttempts(latest, new Date());
    } catch (e) {
      this.running = false;
      throw e;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `backup-${stamp}.dump`;
    const tmp = join(tmpdir(), `sham-${randomUUID()}.dump`);
    try {
      let location = ''; let size = 0; let checksum = '';
      if (cfg.enabled) {
        const pg = pgParts(this.config.databaseUrl);
        const dump = await run('pg_dump', [...pg.args, '-Fc', '-f', tmp, pg.database], pg.env, FULL_COPY_TIMEOUT_MS);
        if (dump.code !== 0) throw new Error(`pg_dump failed: ${dump.err.slice(-500)}`);
        size = (await fs.stat(tmp)).size;
        if (size === 0) throw new Error('pg_dump produced an empty file.');
        checksum = await sha256File(tmp);
        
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
          const uj = (await up.json().catch((e: Error) => { backupLog.warn(`Drive response was not JSON: ${e.message}`); return {}; })) as { id?: string; size?: string };
          if (!up.ok || !uj.id) throw new Error(`Drive backup upload failed (HTTP ${up.status}).`);
          if (uj.size !== undefined && Number(uj.size) !== size) throw new Error('Drive stored a different size than the dump that was sent.');
          location = `drive://${cfg.endpoint}/${name}`;
          // Retention: only this system's own backup files in the folder are pruned.
          const files: { id: string; name: string }[] = [];
          let pageToken: string | undefined;
          do {
            const q = encodeURIComponent(`'${cfg.endpoint}' in parents and trashed = false`);
            const listed = await driveApi(token, `/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name)&pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
            if (!listed.ok) throw new Error(`Drive retention listing failed (HTTP ${listed.status}).`);
            const lj = (await listed.json().catch((e: Error) => { backupLog.warn(`Drive response was not JSON: ${e.message}`); return {}; })) as { files?: { id: string; name: string }[]; nextPageToken?: string };
            for (const f of lj.files ?? []) files.push(f);
            pageToken = lj.nextPageToken;
          } while (pageToken);
          const own = files.filter((f) => f.name.startsWith('backup-') && f.name.endsWith('.dump')).sort((a, b) => a.name.localeCompare(b.name));
          for (const old of own.slice(0, Math.max(0, own.length - cfg.retention_copies))) {
            const del = await driveApi(token, `/drive/v3/files/${encodeURIComponent(old.id)}`, { method: 'DELETE' });
            if (!del.ok) throw new Error(`Drive retention delete of ${old.name} failed (HTTP ${del.status}).`);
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
              await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: old }));
            }
          } finally { client.destroy(); }
        } else {
          await fs.mkdir(this.localDir(), { recursive: true, mode: 0o700 });
          location = join(this.localDir(), name);
          await copyFileAtomic(tmp, location);
          const files = (await fs.readdir(this.localDir())).filter((f) => f.startsWith('backup-') && f.endsWith('.dump')).sort();
          for (const old of files.slice(0, Math.max(0, files.length - cfg.retention_copies))) {
            await fs.rm(join(this.localDir(), old), { force: true });
          }
        }
      }
      // The screen copies run in the same run, through the same scheduler:
      // pgBackRest base backup (daily, plus weekly/monthly when due) via
      // the provisioning helper, then the restic stored-files snapshot.
      // A failure in any enabled copy fails the run and is recorded.
      let pitr: Record<string, unknown> | null = null;
      if (cfg.pitr_enabled) {
        const modes = pitrModesFor(cfg, new Date());
        // Full pgBackRest copies: the helper allows 2 hours per mode and
        // runs up to three modes, so the wait covers all of them.
        const r = await this.provisionRequest({ action: 'backup', modes }, 6 * 60 * 60_000 + 30 * 60_000);
        pitr = { ok: r.ok === true, at: new Date().toISOString(), modes, attempts,
                 detail: String(r.detail ?? '') };
        await this.touch('last_pitr_run', pitr).catch(logBestEffort('recording last_pitr_run failed'));
        if (r.ok !== true) throw new Error(`point-in-time backup failed: ${String(r.detail ?? 'unknown error')}`);
      }
      let filesRun: Record<string, unknown> | null = null;
      if (cfg.files_enabled) {
        try {
          filesRun = await this.runFilesBackup(cfg);
        } catch (e) {
          await this.touch('last_files_run',
            { ok: false, at: new Date().toISOString(), attempts, error: (e as Error).message }).catch(logBestEffort('recording last_files_run failed'));
          throw e;
        }
        filesRun = { ...filesRun, attempts };
        await this.touch('last_files_run', filesRun).catch(logBestEffort('recording last_files_run failed'));
      }
      const result = { ok: true, at: new Date().toISOString(), destination: cfg.destination, location, size_bytes: size, checksum, reason, pitr, files: filesRun, attempts };
      if (cfg.enabled) await this.touch('last_run', result);
      return result;
    } catch (e) {
      const result = { ok: false, at: new Date().toISOString(), error: (e as Error).message, reason, attempts };
      if (cfg?.enabled) await this.touch('last_run', result).catch(logBestEffort('recording last_run failed'));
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
    await fs.rm(safe, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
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
      const restored = await run('pg_restore', [...pg.args, '-d', scratch, '--no-owner', '--no-privileges', tmp], pg.env, FULL_COPY_TIMEOUT_MS);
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
      await this.touch('last_restore', result).catch(logBestEffort('recording last_restore failed'));
      throw problems.badRequest(`Restore failed: ${(e as Error).message}`);
    } finally {
      await run('psql', [...pg.args, '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS "${scratch}" WITH (FORCE)`], pg.env, 60_000)
        .catch((e: Error) => { backupLog.error(`dropping scratch database ${scratch} failed: ${e.message}`); });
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
      const safetyTmp = join(this.localDir(), `.pre-live-restore-${randomUUID()}.tmp`);
      try {
        const dump = await run('pg_dump', [...pg.args, '-Fc', '-f', safetyTmp, pg.database], pg.env, FULL_COPY_TIMEOUT_MS);
        if (dump.code !== 0) throw new Error(`Safety backup before the live restore failed, nothing was restored: ${dump.err.slice(-300)}`);
        await fs.chmod(safetyTmp, 0o600);
        await fsyncFile(safetyTmp);
        await fs.rename(safetyTmp, safety);
        await fsyncDir(this.localDir());
      } catch (e) {
        await fs.rm(safetyTmp, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
        throw e;
      }
      const restored = await run('pg_restore', [...pg.args, '-d', pg.database, '--clean', '--if-exists', '--no-owner', '--no-privileges', tmp], pg.env, FULL_COPY_TIMEOUT_MS);
      if (restored.code !== 0) throw new Error(`Live pg_restore failed (safety dump kept at ${safety}): ${restored.err.slice(-500)}`);
      const result = { ok: true, live: true, at: new Date().toISOString(), safety_dump: safety, reason: b.reason,
        detail: `Live database restored from the uploaded archive; the pre-restore safety dump is kept at ${safety}.` };
      await this.touch('last_restore', result).catch(logBestEffort('recording last_restore failed'));
      return result;
    } catch (e) {
      const result = { ok: false, live: true, at: new Date().toISOString(), error: (e as Error).message };
      await this.touch('last_restore', result).catch(logBestEffort('recording last_restore failed'));
      throw problems.badRequest(`Live restore failed: ${(e as Error).message}`);
    } finally {
      this.restoring = false;
      if (tmp) await fs.rm(tmp, { force: true }).catch(logBestEffort('cleanup of backup temp file failed'));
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
        const lj = (await listed.json().catch((e: Error) => { backupLog.warn(`Drive response was not JSON: ${e.message}`); return {}; })) as {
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
      const files = (await fs.readdir(this.localDir()).catch((e: Error) => { if (isMissing(e)) return [] as string[]; throw e; }))
        .filter((f) => f.startsWith('backup-') && f.endsWith('.dump')).sort();
      for (const name of files) {
        const st = await fs.stat(join(this.localDir(), name)).catch((e: Error) => { if (!isMissing(e)) backupLog.warn(`backup file stat failed for ${name}: ${e.message}`); return null; });
        await apply(name, name, st?.size ?? null,
          { name, size: st?.size ?? null }, st?.mtime.toISOString() ?? null);
      }
    }
    return { destination: cfg.destination, ...counts, reason: b.reason };
  }

  /**
   * Complete delete of the connector (config, sealed secret, proof, mirror).
   * The server side is purged first (WAL archiving off; pgBackRest config,
   * secret file and SFTP keys removed; stored-files identity removed), the
   * purged outcome is recorded, and only then is the configuration deleted,
   * so deleting never leaves archiving or key material running with no
   * owner. The purge runs unconditionally - a lost provisioned record must
   * not orphan archiving - and every step before the database delete is
   * idempotent, so a failure anywhere leaves the configuration in place
   * and the delete can simply be retried. A failed purge is recorded as
   * disable_required and nothing is deleted.
   */
  async deleteConnection(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(reasonSchema, raw ?? {});
    await this.runtime();
    const result = await this.provisionRequest({ action: 'purge' })
      .catch((e: Error) => ({ ok: false, detail: e.message }));
    if (result.ok !== true) {
      await this.touch('pitr_provisioned', {
        ...result, provisioned: false, disable_required: true,
        at: new Date().toISOString(),
      }).catch(logBestEffort('recording pitr_provisioned failed'));
      throw problems.badRequest(`Point-in-time backup was not purged, so nothing was deleted: ${String(result.detail ?? 'unknown error')}`);
    }
    await this.touch('pitr_provisioned', {
      ...result, provisioned: false, disable_required: false,
      at: new Date().toISOString(),
    });
    await this.touch('files_provisioned',
      { ok: true, provisioned: false, at: new Date().toISOString() });
    // The stored-files SFTP identity (private key, known_hosts) lives under
    // the provisioning folder and is removed with the connection.
    await fs.rm(join(this.provisionDir(), 'files-home'), { recursive: true, force: true });
    await fsyncDir(this.provisionDir()).catch(logBestEffort('provision dir fsync after purge failed'));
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
