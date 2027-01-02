import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { APP_CONFIG, AppConfig } from '../config/config';
import { ProblemException } from '../common/problem';
import { SyslogService } from '../auth/syslog.service';
import { DbService } from '../db/db.service';
import { ClamdScanner, ScannerUnavailable, type Scanner } from './clamav';
import { attachmentPattern, retentionDue, scanRefusal } from '../engines/attachment-engine';
import { ClamdScanner, registerSettingsScanner, ScannerUnavailable, type ScanVerdict, type Scanner } from './clamav';
import { parseEncKey } from '../common/totp';
import { makeVault } from '../integrations/framework/secret-vault';
import { icapScanBytes, mergeScanVerdicts, scanGateVerdict, validateClamdEndpoint, validateVirusTotalBase, virusTotalLookupHash, virusTotalUploadBytes, type ConflictPolicy, type ScanStatus } from './scan-connectors.rules';
import { GcmEncryptor, MasterKeys, Sha256Tap, gcmDecryptStream, newDataKey, sha256Hex, unwrapDataKey, wrapDataKey } from '../config/file-crypto';

/**
 * Object storage for documents, blank forms and zip exports (ADR 0008).
 *
 * `StorageService.store` keeps the methods the documents module has always used: put(key, buffer), putFile(key, path, size), get(key)
 * and remove(key). Since migration 0048 the store also (a) encrypts every object with AES-256-GCM under a random data key (file-crypto.ts),
 * streaming, (b) scans every put() with clamd before anything is stored (SCAN_FAILURE decides what happens when clamd is down) and (c)
 * reads a legacy plaintext object (no envelope row) as it is. A put() that the scanner refuses throws 422 file_rejected, reason malware.
 */

/** The things the documents module needs from object storage. Keys are opaque and random; nothing in a key comes from a user. */
export interface ObjectStorage {
  readonly driver: 's3' | 'local';
  put(key: string, body: Buffer): Promise<void>;
  putFile(key: string, path: string, size: number): Promise<void>;
  get(key: string): Promise<Readable>;
  remove(key: string): Promise<void>;
  /** Writes a stream of known length. `replace` overwrites an existing object (only the re-encrypt maintenance uses it). */
  putStream(key: string, body: Readable, size: number, replace?: boolean): Promise<void>;
}

const VERIFY_IN_MEMORY_BYTES = 4 * 1024 * 1024;
const KEY_RE = /^[a-z0-9]+(\/[a-z0-9-]+)+$/;

function checkKey(key: string): void {
  if (!KEY_RE.test(key) || key.includes('..')) throw new Error('invalid storage key');
}

/** Files on local disk (small installs, tests). Created with mode 0600 inside the configured directory, never overwritten unless asked. */
export class LocalStorage implements ObjectStorage {
  readonly driver = 'local' as const;
  private readonly root: string;
  constructor(dir: string) {
    this.root = resolve(dir);
  }
  private path(key: string): string {
    checkKey(key);
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error('invalid storage key');
    return p;
  }
  async put(key: string, body: Buffer): Promise<void> {
    const p = this.path(key);
    await fs.mkdir(dirname(p), { recursive: true, mode: 0o700 });
    await fs.writeFile(p, body, { flag: 'wx', mode: 0o600 });
  }
  async putFile(key: string, path: string): Promise<void> {
    await this.putStream(key, createReadStream(path), 0);
  }
  async putStream(key: string, body: Readable, _size: number, replace = false): Promise<void> {
    const p = this.path(key);
    await fs.mkdir(dirname(p), { recursive: true, mode: 0o700 });
    if (!replace) {
      await pipeline(body, createWriteStream(p, { flags: 'wx', mode: 0o600 }));
      return;
    }
    const tmp = `${p}.tmp-${randomUUID()}`;
    await pipeline(body, createWriteStream(tmp, { flags: 'wx', mode: 0o600 }));
    await fs.rename(tmp, p);                               // atomic on the same file system
  }
  async get(key: string): Promise<Readable> {
    const p = this.path(key);
    await fs.access(p);
    return createReadStream(p);
  }
  async remove(key: string): Promise<void> {
    await fs.rm(this.path(key), { force: true });
  }
}

/** S3-compatible storage (MinIO on-prem) through the AWS SDK v3 client. Path-style addressing, as MinIO expects. */
export class S3Storage implements ObjectStorage {
  readonly driver = 's3' as const;
  private readonly client: S3Client;
  constructor(private readonly cfg: NonNullable<AppConfig['storage']['s3']>) {
    this.client = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      forcePathStyle: true,
      credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
      // MinIO and other S3-compatible servers do not all accept the newer default checksum trailers.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }
  async put(key: string, body: Buffer): Promise<void> {
    checkKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: body, ContentLength: body.length, ContentType: 'application/octet-stream' }));
  }
  async putFile(key: string, path: string, size: number): Promise<void> {
    await this.putStream(key, createReadStream(path), size);
  }
  async putStream(key: string, body: Readable, size: number): Promise<void> {
    checkKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: body, ContentLength: size, ContentType: 'application/octet-stream' }));
  }
  async get(key: string): Promise<Readable> {
    checkKey(key);
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
    if (!r.Body) throw new Error('empty object');
    return r.Body as Readable;
  }
  async remove(key: string): Promise<void> {
    checkKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }
}

export function storageFor(cfg: AppConfig['storage']): ObjectStorage {
  return cfg.driver === 's3' && cfg.s3 ? new S3Storage(cfg.s3) : new LocalStorage(cfg.localDir);
}

/** Random object key under a prefix: `docs/2026/11/<uuid>`. Never derived from a file name. */
export function newObjectKey(prefix: 'docs' | 'forms' | 'exports' | 'imports' | 'chat', now: Date = new Date()): string {
  return `${prefix}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}`;
}

/** The envelope row of an encrypted object (stored_object_meta). Binary fields are Buffers. */
export interface Envelope {
  storage_key: string;
  driver: 'local' | 's3';
  key_id: string;
  wrapped_key: Buffer;
  nonce: Buffer;
  tag: Buffer;
  plain_sha256: string;
  size_bytes: number;
  scan_status: 'clean' | 'pending_rescan' | 'infected';
}

/** Where envelopes live. The database implementation calls the storage_* functions (migration 0048); tests use an in-memory one. */
export interface MetaStore {
  put(row: Envelope, replace: boolean): Promise<void>;
  get(key: string): Promise<Envelope | null>;
  setScan(key: string, status: 'clean' | 'infected' | 'pending_rescan'): Promise<void>;
  pending(limit: number): Promise<string[]>;
  delete(key: string): Promise<void>;
  list(after: string | null, limit: number): Promise<Envelope[]>;
  rotationBatch(activeKeyId: string, limit: number): Promise<Envelope[]>;
  rewrap(key: string, fromKeyId: string, keyId: string, wrapped: Buffer): Promise<boolean>;
  legacyCandidates(limit: number): Promise<{ storage_key: string; expected_sha256: string | null; size_bytes: number; source: string }[]>;
  expiredExports(limit: number): Promise<{ export_id: string; storage_key: string; expires_at: Date }[]>;
  exportPurged(exportId: string): Promise<void>;
  malwareAlert(title: string, detail: Record<string, unknown>, dedup: string): Promise<void>;
  /** The scan state of each key (Q195, migration 0056): `legacy` for an object without an envelope. */
  scanStates?(keys: string[]): Promise<Map<string, Envelope['scan_status'] | 'legacy'>>;
  attachmentEnqueue?(pattern: string, event: string, subject: Record<string, unknown>, occurrence: string): Promise<string | null>;
  attachmentEngineRegister?(pattern: string, sourceId: string, storageKey: string,
    originalName: string | null, mimeType: string | null, sizeBytes: number | null,
    sha256: string | null): Promise<string | null>;
}

/** What the storage layer tells the System Log and the security alerts. */
export interface StorageEvents {
  log(level: 'info' | 'warn' | 'error', message: string, context: Record<string, unknown>): Promise<void>;
}

export class DbMetaStore implements MetaStore {
  constructor(private readonly db: DbService) {}

  private toEnvelope(r: Record<string, unknown>): Envelope {
    return {
      storage_key: String(r.storage_key), driver: r.driver as 'local' | 's3', key_id: String(r.key_id),
      wrapped_key: Buffer.from(r.wrapped_key as Uint8Array), nonce: Buffer.from(r.nonce as Uint8Array), tag: Buffer.from(r.tag as Uint8Array),
      plain_sha256: String(r.plain_sha256), size_bytes: Number(r.size_bytes), scan_status: r.scan_status as Envelope['scan_status'],
    };
  }

  /** Attachment lifecycle event on the one outbox (9999995 attachment_enqueue -> 12734 queue_enqueue). */
  async attachmentEnqueue(pattern: string, event: string, subject: Record<string, unknown>, occurrence: string): Promise<string | null> {
    void attachmentPattern(pattern);
    const rows = await this.db.client.$queryRaw<{ id: string | null }[]>(
      Prisma.sql`SELECT attachment_enqueue(${pattern}, ${event}, ${JSON.stringify(subject)}::jsonb, ${occurrence})::text AS id`);
    return rows[0]?.id ?? null;
  }

  /** Record one attachment on the unified engine store (9999997) and emit its lifecycle event. */
  async attachmentEngineRegister(pattern: string, sourceId: string, storageKey: string,
    originalName: string | null, mimeType: string | null, sizeBytes: number | null,
    sha256: string | null): Promise<string | null> {
    void attachmentPattern(pattern);
    const rows = await this.db.client.$queryRaw<{ id: string | null }[]>(
      Prisma.sql`SELECT attachment_engine_register(${pattern}, ${sourceId}, ${storageKey},
        ${originalName}, ${mimeType}, ${sizeBytes}::bigint, ${sha256})::text AS id`);
    return rows[0]?.id ?? null;
  }

  async put(row: Envelope, replace: boolean): Promise<void> {
    await this.db.client.$executeRaw(Prisma.sql`SELECT storage_meta_put(${row.storage_key}::text, ${row.driver}::text, ${row.key_id}::text,
      ${row.wrapped_key}::bytea, ${row.nonce}::bytea, ${row.tag}::bytea, ${row.plain_sha256}::text, ${row.size_bytes}::bigint,
      ${row.scan_status}::text, ${replace}::boolean)`);
  }
  async get(key: string): Promise<Envelope | null> {
    const rows = await this.db.client.$queryRaw<Record<string, unknown>[]>(Prisma.sql`SELECT * FROM storage_meta_get(${key}::text)`);
    return rows[0] ? this.toEnvelope(rows[0]) : null;
  }
  async setScan(key: string, status: 'clean' | 'infected' | 'pending_rescan'): Promise<void> {
    await this.db.client.$executeRaw(Prisma.sql`SELECT storage_meta_set_scan(${key}::text, ${status}::text)`);
  }
  async pending(limit: number): Promise<string[]> {
    const rows = await this.db.client.$queryRaw<{ storage_meta_pending: string }[]>(Prisma.sql`SELECT storage_meta_pending(${limit}::int)`);
    return rows.map((r) => r.storage_meta_pending);
  }
  async delete(key: string): Promise<void> {
    await this.db.client.$executeRaw(Prisma.sql`SELECT storage_meta_delete(${key}::text)`);
  }
  async list(after: string | null, limit: number): Promise<Envelope[]> {
    const rows = await this.db.client.$queryRaw<Record<string, unknown>[]>(Prisma.sql`SELECT * FROM storage_meta_list(${after}::text, ${limit}::int)`);
    return rows.map((r) => this.toEnvelope(r));
  }
  async rotationBatch(activeKeyId: string, limit: number): Promise<Envelope[]> {
    const rows = await this.db.client.$queryRaw<Record<string, unknown>[]>(Prisma.sql`SELECT * FROM storage_meta_rotation_batch(${activeKeyId}::text, ${limit}::int)`);
    return rows.map((r) => this.toEnvelope(r));
  }
  async rewrap(key: string, fromKeyId: string, keyId: string, wrapped: Buffer): Promise<boolean> {
    const rows = await this.db.client.$queryRaw<{ storage_meta_rewrap: boolean }[]>(Prisma.sql`SELECT storage_meta_rewrap(${key}::text, ${fromKeyId}::text, ${keyId}::text, ${wrapped}::bytea)`);
    return rows[0]?.storage_meta_rewrap === true;
  }
  async legacyCandidates(limit: number): Promise<{ storage_key: string; expected_sha256: string | null; size_bytes: number; source: string }[]> {
    const rows = await this.db.client.$queryRaw<{ storage_key: string; expected_sha256: string | null; size_bytes: bigint; source: string }[]>(
      Prisma.sql`SELECT * FROM storage_legacy_candidates(${limit}::int)`);
    return rows.map((r) => ({ ...r, size_bytes: Number(r.size_bytes) }));
  }
  async expiredExports(limit: number): Promise<{ export_id: string; storage_key: string; expires_at: Date }[]> {
    return this.db.client.$queryRaw(Prisma.sql`SELECT export_id::text, storage_key, expires_at FROM storage_expired_exports(${limit}::int)`);
  }
  async exportPurged(exportId: string): Promise<void> {
    await this.db.client.$executeRaw(Prisma.sql`SELECT storage_export_purged(${exportId}::uuid)`);
  }
  async malwareAlert(title: string, detail: Record<string, unknown>, dedup: string): Promise<void> {
    await this.db.client.$executeRaw(Prisma.sql`SELECT storage_malware_alert(${title}::text, ${JSON.stringify(detail)}::jsonb, ${dedup}::text, NULL::uuid)`);
  }
  async scanStates(keys: string[]): Promise<Map<string, Envelope['scan_status'] | 'legacy'>> {
    const out = new Map<string, Envelope['scan_status'] | 'legacy'>();
    for (let i = 0; i < keys.length; i += 5000) {
      const rows = await this.db.tx.$queryRaw<{ storage_key: string; scan_status: string }[]>(Prisma.sql`SELECT * FROM storage_scan_states(${keys.slice(i, i + 5000)}::text[])`);
      for (const r of rows) out.set(r.storage_key, r.scan_status as Envelope['scan_status'] | 'legacy');
    }
    return out;
  }
}

/** The encryption, scan and envelope layer over a raw driver. Used by StorageService and by the maintenance jobs. */
export class ProtectedStorage implements ObjectStorage {
  readonly driver: 's3' | 'local';
  private readonly log = new Logger('Storage');
  constructor(
    private readonly raw: ObjectStorage,
    private readonly meta: MetaStore,
    private readonly keys: MasterKeys,
    private readonly scanner: Scanner | null,
    private readonly scanFailure: 'fail_closed' | 'fail_open',
    private readonly events: StorageEvents,
  ) {
    this.driver = raw.driver;
  }

  get scanning(): boolean {
    return this.scanner !== null;
  }

  /** Retention decision for one attachment pattern (legal hold wins). */
  attachmentRetentionDue(pattern: string, createdAt: Date, legalHold: boolean): boolean {
    void attachmentPattern(pattern); // unknown pattern is refused, never purged
    return retentionDue(pattern, createdAt, new Date(), legalHold);
  }

  /** Scans an upload, fail-closed: no scanner, an unreachable scanner, or a
   * non-verdict refuses the upload; fail_open is no longer honoured. */
  private async scanUpload(key: string, body: Buffer): Promise<'clean'> {
    const refusal = scanRefusal({ scannerConfigured: this.scanner !== null, verdict: this.scanner ? 'clean' : null });
    if (refusal || !this.scanner) {
      await this.events.log('error', 'upload refused: virus scanner unavailable', { storage_key: key });
      throw new ProblemException(503, 'malware_scan_unavailable', { detail: 'The virus scanner is not available: try again later.' });
    }
  /**
   * Scans an upload. Returns the scan status to store: clean only when a scanner actually
   * passed the bytes. Item 252: with no scanner configured the file is NOT clean — it is
   * pending_rescan (unscanned), stays in download quarantine, and the rescan job releases
   * it once a scanner exists. The same holds when clamd was down and SCAN_FAILURE is fail_open.
   */
  private async scanUpload(key: string, body: Buffer): Promise<'clean' | 'pending_rescan'> {
    if (!this.scanner) {
      await this.events.log('warn', 'upload stored without a virus scan (no scanner configured): flagged for rescan', { storage_key: key, size_bytes: body.length });
      return 'pending_rescan';
    try {
      const v = await this.scanner.scan(body, key);
      if (!v.infected) return 'clean';
      const sha = sha256Hex(body);
      await this.events.log('warn', 'upload refused: malware', { storage_key: key, signature: v.signature, size_bytes: body.length, sha256: sha });
      await this.meta.malwareAlert('A file upload was refused: malware found', { storage_key: key, signature: v.signature, size_bytes: body.length, sha256: sha, stage: 'upload' }, `malware_upload:${key}`);
      throw new ProblemException(422, 'file_rejected', {
        detail: 'The file contains malware and was not stored.', extra: { reason: 'malware' },
        errors: [{ path: '/file', code: 'malware', message: 'The file was refused by the virus scan.' }],
      });
    } catch (e) {
      if (!(e instanceof ScannerUnavailable)) throw e;
      void this.scanFailure; // retained for config compatibility; policy is fail-closed
      await this.events.log('error', 'upload refused: virus scanner unavailable', { storage_key: key, reason: e.message });
      throw new ProblemException(503, 'malware_scan_unavailable', { detail: 'The virus scanner is not available: try again later.' });
      if (e.message === 'settings-scanner-off' || e.message === 'virustotal-pending' || e.message.startsWith('settings-fail-open')) {
        await this.events.log('warn', 'upload stored unscanned or pending an external verdict: flagged for rescan', { storage_key: key, reason: e.message });
        return 'pending_rescan';
      }
      if (e.message.startsWith('settings-fail-closed')) {
        await this.events.log('error', 'upload refused: virus scanner unavailable (Settings scan_failure=fail_closed)', { storage_key: key, reason: e.message });
        throw new ProblemException(503, 'malware_scan_unavailable', { detail: 'The virus scanner is not available: try again later.' });
      if (this.scanFailure === 'fail_closed') {
        await this.events.log('error', 'upload refused: virus scanner unavailable', { storage_key: key, reason: e.message });
      await this.events.log('warn', 'upload accepted without a virus scan (fail_open): flagged for rescan', { storage_key: key, reason: e.message });
      return 'pending_rescan';
    }
  }

  /** Encrypts a stream into a new object and writes its envelope. The object is removed again when the envelope cannot be written. */
  private async encryptAndStore(key: string, source: Readable, size: number, scan: 'clean' | 'pending_rescan', replace = false): Promise<void> {
    const { dataKey, nonce } = newDataKey();
    const master = this.keys.keys.get(this.keys.activeId);
    if (!master) throw new Error('no active master key');
    const wrapped = wrapDataKey(master, dataKey);
    const enc = new GcmEncryptor(dataKey, nonce);
    const tap = new Sha256Tap();
    await this.raw.putStream(key, source.pipe(tap.stream).pipe(enc.stream), size, replace);
    const row: Envelope = {
      storage_key: key, driver: this.raw.driver, key_id: this.keys.activeId, wrapped_key: wrapped, nonce, tag: enc.tag(),
      plain_sha256: tap.digest(), size_bytes: size, scan_status: scan,
    };
    try {
      await this.meta.put(row, replace);
    } catch (e) {
      if (!replace) await this.raw.remove(key).catch(() => undefined);
      throw e;
    }
  }

  async put(key: string, body: Buffer): Promise<void> {
    checkKey(key);
    const scan = await this.scanUpload(key, body);
    await this.encryptAndStore(key, Readable.from(chunked(body)), body.length, scan);
  }

  async putFile(key: string, path: string, size: number): Promise<void> {
    checkKey(key);
    await this.encryptAndStore(key, createReadStream(path), size, 'clean');   // generated content (zip exports): not scanned
  }

  /**
   * Content Workspace generated itself, with no user file inside (CSV log exports, owner answer Q195): encrypted like every object but not sent to the
   * Content the system generated itself, with no user file inside (CSV log exports, owner answer Q195): encrypted like every object but not sent to the
   * virus scanner, so a clamd outage does not stop the export. The caller sanitizes the content (CSV cells that could run as a formula are quoted).
   * A zip of uploaded files never comes here: it is built only from files that passed the scan.
   */
  async putGenerated(key: string, body: Buffer): Promise<void> {
    checkKey(key);
    await this.encryptAndStore(key, Readable.from(chunked(body)), body.length, 'clean');
  }

  async putStream(key: string, body: Readable, size: number, replace = false): Promise<void> {
    checkKey(key);
    // Item 252: a streamed upload is never scanned here, so it is never stored clean;
    // pending_rescan quarantines the download until the rescan job passes it.
    await this.encryptAndStore(key, body, size, 'pending_rescan', replace);
  }

  async get(key: string): Promise<Readable> {
    checkKey(key);
    const row = await this.meta.get(key);
    if (!row) return this.raw.get(key);                     // legacy plaintext object
    if (row.scan_status === 'infected') throw new ProblemException(404, 'not_found', { detail: 'The file does not exist.' });
    // Q195 + packages 30/58: a pending file stays in download quarantine only while a
    // scanner is actually enabled in Settings (passed Test fingerprint). With every
    // connector OFF (the default) the file is never marked clean, but downloads keep
    // working exactly as before activation; enabling a scanner re-arms quarantine
    // until the rescan passes it.
    if (row.scan_status === 'pending_rescan' && this.scanner
      && (this.scanner.anyEnabled ? await this.scanner.anyEnabled() : true)) {
      throw new ProblemException(409, 'file_pending_scan', { detail: 'The file waits for the virus scan and cannot be downloaded yet: try again later.' });
    }
    const master = this.keys.keys.get(row.key_id);
    if (!master) throw new Error(`no master key for ${row.key_id}`);
    const dataKey = unwrapDataKey(master, row.wrapped_key);
    const raw = await this.raw.get(key);
    const dec = gcmDecryptStream(dataKey, row.nonce, row.tag);
    raw.once('error', (e) => dec.destroy(e));
    raw.pipe(dec);
    // No plaintext leaves before the GCM tag is verified (security review of 0048): GCM authenticates only at the end of the stream,
    // so the whole object is decrypted and checked first. Small objects are checked in memory (bounded by the envelope size); larger ones
    // are spooled to a private temp file re-encrypted under an ephemeral in-memory key (no plaintext ever touches the disk), and the file is
    // unlinked as soon as it is reopened, so only the open descriptor keeps it.
    const expected = Number(row.size_bytes);
    if (expected <= VERIFY_IN_MEMORY_BYTES) {
      const parts: Buffer[] = [];
      let n = 0;
      for await (const c of dec) {                            // throws on a wrong tag, before anything is returned
        n += (c as Buffer).length;
        if (n > expected) { dec.destroy(); throw new Error('storage: object longer than its envelope (integrity)'); }
        parts.push(c as Buffer);
      }
      const plain = Buffer.concat(parts);
      // Q199: besides the GCM tag, the plaintext must match the recorded size and SHA-256 before a byte is released
      if (plain.length !== expected || sha256Hex(plain) !== row.plain_sha256) throw new Error('storage: object does not match its envelope (integrity)');
      return Readable.from([plain]);
    }
    const dir = await fs.mkdtemp(join(tmpdir(), 'workspace-dec-'));   // mode 0700, owned by the API user
    const tmp = join(dir, 'spool');
    const ek = randomBytes(32);
    const iv = randomBytes(16);
    const tap = new Sha256Tap();
    let spooled = 0;
    const count = new Transform({ transform(c: Buffer, _e, cb) { spooled += c.length; cb(null, c); } });
    try {
      await pipeline(dec, tap.stream, count, createCipheriv('aes-256-ctr', ek, iv), createWriteStream(tmp, { mode: 0o600, flags: 'wx' }));   // tag checked at the end
      // Q199: the size and the SHA-256 of the plaintext are checked too, before the response starts
      if (spooled !== expected || tap.digest() !== row.plain_sha256) throw new Error('storage: object does not match its envelope (integrity)');
    } catch (e) {
      await fs.rm(dir, { recursive: true, force: true });
      throw e;
    }
    const fh = await fs.open(tmp, 'r');
    await fs.rm(dir, { recursive: true, force: true });       // unlinked now: only the descriptor keeps the (encrypted) spool
    const src = fh.createReadStream();
    const out = src.pipe(createDecipheriv('aes-256-ctr', ek, iv));
    src.once('error', (e) => out.destroy(e));
    out.once('close', () => { src.destroy(); });
    return out;
  }

  async remove(key: string): Promise<void> {
    checkKey(key);
    await this.raw.remove(key);
    await this.meta.delete(key);
  }

  /** Decrypts an object and compares its SHA-256 and size with the envelope. Returns null when they agree, else the reason. */
  async verify(key: string): Promise<string | null> {
    const row = await this.meta.get(key);
    if (!row) return 'no envelope row';
    try {
      const body = await this.readPlainRaw(key);
      if (body.length !== row.size_bytes) return `size ${body.length}, expected ${row.size_bytes}`;
      if (sha256Hex(body) !== row.plain_sha256) return 'SHA-256 differs from the recorded value';
      return null;
    } catch (e) {
      return e instanceof Error ? e.message.split('\n')[0] ?? 'unreadable' : 'unreadable';
    }
  }

  /** Plain bytes of an object, for maintenance (rescan, verify, re-encrypt). Legacy objects are read as they are. */
  async readPlain(key: string): Promise<Buffer> {
    const s = await this.get(key);
    const chunks: Buffer[] = [];
    for await (const c of s) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
    return Buffer.concat(chunks);
  }


  /** Rescans the plain bytes of an object that was stored while clamd was down. Returns the new status. */
  async rescan(key: string): Promise<'clean' | 'infected' | 'pending_rescan'> {
    if (!this.scanner) return 'pending_rescan';
    const row = await this.meta.get(key);
    if (!row) return 'clean';
    try {
      const body = await this.readPlainRaw(key);
      const v = await this.scanner.scan(body, key);
      if (v.infected) {
        await this.meta.setScan(key, 'infected');
        await this.meta.malwareAlert('A stored file was found to contain malware on rescan', { storage_key: key, signature: v.signature, stage: 'rescan' }, `malware_rescan:${key}`);
        await this.events.log('error', 'rescan found malware: the file is quarantined', { storage_key: key, signature: v.signature });
        return 'infected';
      }
      await this.meta.setScan(key, 'clean');
      return 'clean';
    } catch (e) {
      if (e instanceof ScannerUnavailable) return 'pending_rescan';
      throw e;
    }
  }

  private async readPlainRaw(key: string): Promise<Buffer> {
    const row = await this.meta.get(key);
    if (!row) return this.readPlain(key);
    const master = this.keys.keys.get(row.key_id);
    if (!master) throw new Error(`no master key for ${row.key_id}`);
    const dec = gcmDecryptStream(unwrapDataKey(master, row.wrapped_key), row.nonce, row.tag);
    const raw = await this.raw.get(key);
    raw.once('error', (e) => dec.destroy(e));
    raw.pipe(dec);
    const chunks: Buffer[] = [];
    for await (const c of dec) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
    return Buffer.concat(chunks);
  }

  /** Rewraps the data keys of the envelopes that are not under the active master key. The content is not read or written. */
  async rewrapBatch(limit: number): Promise<{ rewrapped: number; failed: number }> {
    const master = this.keys.keys.get(this.keys.activeId);
    if (!master) throw new Error('no active master key');
    const rows = await this.meta.rotationBatch(this.keys.activeId, limit);
    let rewrapped = 0, failed = 0;
    for (const r of rows) {
      const old = this.keys.keys.get(r.key_id);
      if (!old) {
        failed++;
        continue;
      }
      try {
        const dk = unwrapDataKey(old, r.wrapped_key);
        const ok = await this.meta.rewrap(r.storage_key, r.key_id, this.keys.activeId, wrapDataKey(master, dk));
        if (ok) rewrapped++;
      } catch {
        failed++;
      }
    }
    return { rewrapped, failed };
  }

  /** One-off: encrypts a legacy plaintext object in place. The envelope is written first and removed again if the object cannot be replaced. */
  async encryptLegacy(key: string, expectedSha256: string | null): Promise<'encrypted' | 'skipped' | 'mismatch'> {
    checkKey(key);
    if (await this.meta.get(key)) return 'skipped';
    const plainStream = await this.raw.get(key);
    const tmp = join(tmpdir(), `workspace-enc-${randomUUID()}`);
    const { dataKey, nonce } = newDataKey();
    const master = this.keys.keys.get(this.keys.activeId);
    if (!master) throw new Error('no active master key');
    const enc = new GcmEncryptor(dataKey, nonce);
    const tap = new Sha256Tap();
    let size = 0;
    const counter = new Transform({ transform(c: Buffer, _e, cb) { size += c.length; cb(null, c); } });
    try {
      await pipeline(plainStream, tap.stream, counter, enc.stream, createWriteStream(tmp, { flags: 'wx', mode: 0o600 }));
      if (expectedSha256 && tap.digest() !== expectedSha256) return 'mismatch';
      const row: Envelope = {
        storage_key: key, driver: this.raw.driver, key_id: this.keys.activeId, wrapped_key: wrapDataKey(master, dataKey), nonce: Buffer.from(nonce),
        tag: enc.tag(), plain_sha256: tap.digest(), size_bytes: size, scan_status: 'pending_rescan', // item 252: a legacy object was never scanned
      };
      await this.meta.put(row, false);
      try {
        await this.raw.putStream(key, createReadStream(tmp), size, true);
      } catch (e) {
        await this.meta.delete(key);
        throw e;
      }
      return 'encrypted';
    } finally {
      await fs.rm(tmp, { force: true });
    }
  }
}

function* chunked(body: Buffer, size = 64 * 1024): Generator<Buffer> {
  for (let off = 0; off < body.length; off += size) yield body.subarray(off, off + size);
  if (body.length === 0) yield Buffer.alloc(0);
}

/**
 * Packages 30/58 actual linking: the Settings connectors are the only
 * scanner activation path (documents.scan_connectors /
 * documents.virustotal_icap, OFF by default, Test fingerprint enforced
 * at this runtime gate). The legacy MALWARE_SCAN/CLAMD_* environment no
 * longer activates or bypasses anything. Off means pending_rescan,
 * never clean; an infected verdict from any enabled scanner refuses
 * the upload (conflict policy from Settings); a pending external
 * verdict quarantines and enters automation_event_outbox for retry.
 */
export class SettingsScanner implements Scanner {
  constructor(private readonly db: DbService, private readonly config?: AppConfig) {}

  private async settings(key: string): Promise<Record<string, unknown>> {
    const rows = await this.db.client.$queryRaw<{ value: Record<string, unknown> }[]>(
      Prisma.sql`SELECT value FROM public.settings WHERE key = ${key}`);
    return rows[0]?.value ?? { enabled: false };
  }

  /** Sealed VirusTotal key only: the vault envelope in the settings row; plaintext is never stored or read. */
  private async apiKey(vt?: Record<string, unknown>): Promise<string> {
    if (!this.config) return '';
    const cfg = vt ?? await this.settings('documents.virustotal_icap');
    const envelope = typeof cfg.api_key_envelope === 'string' ? cfg.api_key_envelope : '';
    if (!envelope) return '';
    try {
      return makeVault(this.config.fileEnc, parseEncKey(this.config.totpEncKey))
        .decrypt('documents.virustotal_icap', envelope);
    } catch { return ''; }
  }

  private async enqueue(kind: string, dedupe: string, payload: Record<string, unknown>, maxAttempts: number): Promise<void> {
    try {
      const body = {
        dedupe_key: createHash('sha256').update(dedupe).digest('hex'),
        connector_key: 'documents.virustotal_icap', kind, payload, max_attempts: maxAttempts,
      };
      await this.db.client.$queryRaw(Prisma.sql`SELECT scan_connector_delivery_enqueue(${JSON.stringify(body)}::jsonb)`);
    } catch { /* the verdict stays pending_rescan; the nightly rescan is the backstop */ }
  }

  /** Download-quarantine gate: any enabled, fingerprint-passed scanner configured. */
  async anyEnabled(): Promise<boolean> {
    const s = await this.settings('documents.scan_connectors');
    if (scanGateVerdict(s).ok && s.clamav_enabled === true) return true;
    const vt = await this.settings('documents.virustotal_icap');
    if (!scanGateVerdict(vt).ok) return false;
    if (typeof vt.icap_url === 'string' && vt.icap_url.length > 0) return true;
    return (await this.apiKey(vt)).length > 0;
  }

  async ping(): Promise<boolean> {
    const s = await this.settings('documents.scan_connectors');
    if (!scanGateVerdict(s).ok || s.clamav_enabled !== true) return false;
    if (!validateClamdEndpoint(s.clamd_host ?? '127.0.0.1', s.clamd_port ?? 3310, s.timeout_ms ?? 10000).ok) return false;
    return new ClamdScanner({
      host: String(s.clamd_host ?? '127.0.0.1'), port: Number(s.clamd_port ?? 3310),
      timeoutMs: Number(s.timeout_ms ?? 10000),
    }).ping();
  }

  async scan(body: Buffer | Readable, storageKey?: string): Promise<ScanVerdict> {
    const s = await this.settings('documents.scan_connectors');
    const vt = await this.settings('documents.virustotal_icap');
    const clamOn = scanGateVerdict(s).ok && s.clamav_enabled === true;
    const vtKey = scanGateVerdict(vt).ok ? await this.apiKey(vt) : '';
    const vtOn = scanGateVerdict(vt).ok && vtKey.length > 0;
    const icapOn = scanGateVerdict(vt).ok && typeof vt.icap_url === 'string' && vt.icap_url.length > 0;
    if (!clamOn && !vtOn && !icapOn) throw new ScannerUnavailable('settings-scanner-off');
    const policy = ((vtOn || icapOn ? vt.conflict_policy : s.conflict_policy) === 'pending_wins'
      ? 'pending_wins' : 'infected_wins') as ConflictPolicy;
    const verdicts: ScanStatus[] = [];
    let signature: string | undefined;
    if (clamOn) {
      if (!validateClamdEndpoint(s.clamd_host ?? '127.0.0.1', s.clamd_port ?? 3310, s.timeout_ms ?? 10000).ok) {
        throw new ScannerUnavailable(s.scan_failure === 'fail_open'
          ? 'settings-fail-open: invalid clamd endpoint in Settings'
          : 'settings-fail-closed: invalid clamd endpoint in Settings');
      }
      try {
        const verdict = await new ClamdScanner({
          host: String(s.clamd_host ?? '127.0.0.1'), port: Number(s.clamd_port ?? 3310),
          timeoutMs: Number(s.timeout_ms ?? 10000),
        }).scan(body);
        if (verdict.infected) {
          if (policy === 'infected_wins') return verdict;
          signature = verdict.signature;
          verdicts.push('infected');
        } else verdicts.push('clean');
      } catch (e) {
        if (!(e instanceof ScannerUnavailable)) throw e;
        throw new ScannerUnavailable(s.scan_failure === 'fail_open'
          ? `settings-fail-open: ${e.message}` : `settings-fail-closed: ${e.message}`);
      }
    }
    if ((vtOn || icapOn) && !Buffer.isBuffer(body)) throw new ScannerUnavailable('virustotal-pending');
    if (vtOn && Buffer.isBuffer(body)) {
      const sha = sha256Hex(body);
      const base = String(vt.virustotal_base_url ?? 'https://www.virustotal.com');
      const payload = { sha256: sha, ...(storageKey ? { storage_key: storageKey } : {}) };
      if (!validateVirusTotalBase(base).ok) throw new ScannerUnavailable('virustotal-pending');
      const quota = await this.db.client.$queryRaw<{ r: { allowed: boolean } }[]>(
        Prisma.sql`SELECT scan_connector_quota_consume(${Number(vt.daily_quota ?? 500)}::int) AS r`);
      if (!quota[0]?.r?.allowed) {
        await this.enqueue('virustotal_lookup', `vt:${sha}:${storageKey ?? ''}`, payload, Number(vt.max_attempts ?? 5));
        verdicts.push('pending_rescan');
      } else {
        const mapping = (vt.field_mapping && typeof vt.field_mapping === 'object')
          ? vt.field_mapping as Record<string, string> : {};
        let out;
        try {
          out = await virusTotalLookupHash(base, vtKey, sha, mapping);
        } catch {
          await this.enqueue('virustotal_lookup', `vt:${sha}:${storageKey ?? ''}`, payload, Number(vt.max_attempts ?? 5));
          out = null;
        }
        if (!out || !out.verdict) {
          if (out) await this.enqueue('virustotal_lookup', `vt:${sha}:${storageKey ?? ''}`, payload, Number(vt.max_attempts ?? 5));
          verdicts.push('pending_rescan');
        } else if (out.status === 404 && vt.vt_upload_enabled === true && body.length <= 32 * 1024 * 1024) {
          const uploadQuota = await this.db.client.$queryRaw<{ r: { allowed: boolean } }[]>(
            Prisma.sql`SELECT scan_connector_quota_consume(${Number(vt.daily_quota ?? 500)}::int) AS r`);
          if (!uploadQuota[0]?.r?.allowed) {
            await this.enqueue('virustotal_lookup', `vt:${sha}:${storageKey ?? ''}`, payload, Number(vt.max_attempts ?? 5));
          } else {
            try {
              const uploaded = await virusTotalUploadBytes(base, vtKey, 'upload.bin', body);
              if (uploaded.analysisId) {
                await this.enqueue('virustotal_analysis', `vta:${uploaded.analysisId}:${storageKey ?? ''}`,
                  { ...payload, analysis_id: uploaded.analysisId }, Number(vt.max_attempts ?? 5));
              } else {
                await this.enqueue('virustotal_lookup', `vt:${sha}:${storageKey ?? ''}`, payload, Number(vt.max_attempts ?? 5));
              }
            } catch {
              await this.enqueue('virustotal_lookup', `vt:${sha}:${storageKey ?? ''}`, payload, Number(vt.max_attempts ?? 5));
            }
          }
          verdicts.push('pending_rescan');
        } else {
          if (out.verdict.status === 'pending_rescan') {
            await this.enqueue('virustotal_lookup', `vt:${sha}:${storageKey ?? ''}`, payload, Number(vt.max_attempts ?? 5));
          }
          if (out.verdict.status === 'infected') {
            if (policy === 'infected_wins') return { infected: true, signature: out.verdict.signature ?? 'virustotal' };
            signature = out.verdict.signature ?? signature;
          }
          verdicts.push(out.verdict.status);
        }
      }
    }
    if (icapOn && Buffer.isBuffer(body)) {
      // ICAP in the upload path: real bytes beside ClamAV, failure quarantines.
      const mapping = (vt.field_mapping && typeof vt.field_mapping === 'object')
        ? vt.field_mapping as Record<string, string> : {};
      const verdict = await icapScanBytes(String(vt.icap_url), 'upload.bin', body, 30000, mapping.icap_virus_header ?? 'X-Virus-ID');
      if (verdict.status === 'infected') {
        if (policy === 'infected_wins') return { infected: true, signature: verdict.signature ?? 'icap' };
        signature = verdict.signature ?? signature;
      }
      if (verdict.status === 'pending_rescan') {
        const sha = sha256Hex(body);
        await this.enqueue('icap_scan', `icap:${sha}:${storageKey ?? ''}`,
          { sha256: sha, ...(storageKey ? { storage_key: storageKey } : {}) }, Number(vt.max_attempts ?? 5));
      }
      verdicts.push(verdict.status);
    }
    const merged = mergeScanVerdicts(verdicts, policy);
    if (merged === 'infected') return { infected: true, signature: signature ?? 'scan' };
    if (merged !== 'clean') throw new ScannerUnavailable('virustotal-pending');
    return { infected: false };
  }
}

@Injectable()
export class StorageService {
  /** Attachment lifecycle event on the one outbox (9999995). */
  attachmentEnqueue(pattern: string, event: string, subject: Record<string, unknown>, occurrence: string): Promise<string | null> {
    return this.meta.attachmentEnqueue?.(pattern, event, subject, occurrence) ?? Promise.resolve(null);
  }

  /** Record one attachment on the unified engine store (9999997). */
  attachmentEngineRegister(pattern: string, sourceId: string, storageKey: string,
    originalName: string | null, mimeType: string | null, sizeBytes: number | null,
    sha256: string | null): Promise<string | null> {
    return this.meta.attachmentEngineRegister?.(pattern, sourceId, storageKey,
      originalName, mimeType, sizeBytes, sha256) ?? Promise.resolve(null);
  }

  readonly store: ProtectedStorage;
  readonly meta: MetaStore;
  private readonly logger = new Logger('StorageService');
  constructor(@Inject(APP_CONFIG) config: AppConfig, db: DbService, syslog: SyslogService) {
    if (config.scan.mode === 'clamd') {
      this.logger.warn('MALWARE_SCAN/CLAMD_* environment is ignored: virus scanning is activated only from Settings (OCR/ClamAV + VirusTotal/ICAP, Test fingerprint enforced); unscanned uploads stay pending_rescan in download quarantine');
    }
    const scanner = new SettingsScanner(db, config);
    registerSettingsScanner(scanner);
    this.meta = new DbMetaStore(db);
    this.store = new ProtectedStorage(storageFor(config.storage), this.meta, config.fileEnc, scanner, 'fail_closed', {
      log: (level, message, context) => syslog.write(level, message, context, undefined, undefined, 'storage'),
    });
  }
}
