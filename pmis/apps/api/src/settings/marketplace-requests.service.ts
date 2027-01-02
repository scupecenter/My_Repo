import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { dirname } from 'node:path';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import {
  marketplaceApprovalsPutSchema, marketplaceDecideSchema, marketplaceReleaseEnabledSchema, marketplaceReleasePostSchema,
  marketplaceReleaseRescanSchema, marketplaceRequestPostSchema, marketplaceWithdrawSchema,
} from './marketplace-requests.schema';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { quarantineSettings, scannerFromConfig, scanStream } from '../documents/quarantine';
import { StorageService, newObjectKey } from '../documents/storage.service';

/**
 * FT-32 PART 2 (contract 0.15.5073, migrations 9401/9402): the App Marketplace approval workflow and the release records.
 * Thin pass-through: every rule (role separation requester/approver (the approver applies; no separate installer role), expiry, compatibility, rollback snapshot
 * restore, audit) lives in the SECURITY DEFINER doors of the two migrations; this service checks the caller's right and
 * forwards. No new permission key.
 */
@Injectable()
export class MarketplaceRequestsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly storage: StorageService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw problems.forbidden('action_forbidden', 'System Admin only.');
  }

  /** GET /settings/marketplace/approvals */
  async approvals(): Promise<{ request_ttl_days: number; alerts: boolean; retention_days: number; version: number }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.db.tx.$queryRaw<{ j: { request_ttl_days: number; alerts: boolean; retention_days: number; version: number } }[]>(Prisma.sql`
      SELECT public.marketplace_approvals_json() AS j`);
    return rows[0]!.j;
  }

  /** PUT /settings/marketplace/approvals (System Admin, reason, If-Match, audited) */
  async saveApprovals(ifMatch: string | undefined, body: unknown) {
    await this.requireSystemAdmin();
    const b = parse(marketplaceApprovalsPutSchema, body);
    const rows = await this.db.tx.$queryRaw<{ j: { version: number } }[]>(Prisma.sql`
      SELECT public.admin_save_marketplace_approvals(${b.request_ttl_days}::int, ${b.alerts}::boolean, ${b.retention_days}::int, ${b.reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
    return rows[0]!.j;
  }

  /** GET /settings/marketplace/requests?status= */
  async requests(status: string | undefined) {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.db.tx.$queryRaw<unknown[]>(Prisma.sql`
      SELECT * FROM public.marketplace_requests_json(${status ?? null})`);
  }

  /** POST /settings/marketplace/requests (any signed-in user) */
  async request(body: unknown): Promise<{ id: string }> {
    const b = parse(marketplaceRequestPostSchema, body);
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT public.me_marketplace_request(${b.card_key}, ${b.action}, ${b.note ?? null}, ${b.release_id ?? null}::uuid) AS id`);
    return rows[0]!;
  }

  /** POST /settings/marketplace/requests/:id/withdraw (the requester) */
  async withdraw(id: string, body: unknown): Promise<{ ok: true }> {
    const b = parse(marketplaceWithdrawSchema, body ?? {});
    await this.db.tx.$executeRaw(Prisma.sql`SELECT public.me_marketplace_request_withdraw(${parse(uuidSchema, id)}::uuid, ${b.reason ?? null})`);
    return { ok: true };
  }

  /** PUT /settings/marketplace/requests/:id/decision (System Admin, not the requester; reason, If-Match, audited) */
  async decide(id: string, ifMatch: string | undefined, body: unknown) {
    await this.requireSystemAdmin();
    const b = parse(marketplaceDecideSchema, body);
    const rows = await this.db.tx.$queryRaw<{ j: { row_version: number } }[]>(Prisma.sql`
      SELECT public.marketplace_request_decide(${parse(uuidSchema, id)}::uuid, ${b.approve}::boolean, ${b.reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
    return rows[0]!.j;
  }

  /** POST /settings/marketplace/requests/:id/apply (System Admin, not the requester; If-Match, audited) */
  async apply(id: string, ifMatch: string | undefined) {
    await this.requireSystemAdmin();
    const rows = await this.db.tx.$queryRaw<{ j: { row_version: number } }[]>(Prisma.sql`
      SELECT public.marketplace_request_apply(${parse(uuidSchema, id)}::uuid, ${parseIfMatch(ifMatch)}::int) AS j`);
    return rows[0]!.j;
  }

  /** GET /settings/marketplace/releases?card= */
  async releases(card: string | undefined) {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.db.tx.$queryRaw<unknown[]>(Prisma.sql`
      SELECT * FROM public.marketplace_releases_json(${card ?? null})`);
  }

  private async quarantineCfg() {
    const rows = await this.db.tx.$queryRaw<{ j: { quarantine?: unknown } }[]>(
      Prisma.sql`SELECT public.file_protection_settings_json() AS j`).catch((err: unknown) => { console.warn('[p1] marketplace-requests.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
    return quarantineSettings(rows[0]?.j?.quarantine ?? null);
  }

  /**
   * POST /settings/marketplace/releases (System Admin, reason, audited): metadata only. Item 7: a release
   * without its package can never claim a scan verdict; while marketplace_require_package_scan is on (the
   * default) this door refuses and the package upload below is the only way in. With the switch off the
   * release is recorded scan_pending (never scan_pass from a client's word) and cannot be enabled until a
   * real package scan passes.
   */
  async recordRelease(body: unknown): Promise<{ id: string; scan_status: string }> {
    await this.requireSystemAdmin();
    const b = parse(marketplaceReleasePostSchema, body);
    const cfg = await this.quarantineCfg();
    if (cfg.marketplace_require_package_scan) {
      throw problems.validation([{ path: '/file', code: 'package_required', message: 'Upload the release package itself (multipart field "file"): the server hashes and scans it. A scan verdict is never taken from the request.' }]);
    }
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT public.admin_record_marketplace_release(${b.card_key}, ${b.version}, ${null}, ${b.compat_min ?? null}, ${b.compat_max ?? null},
        ${b.changelog_en ?? null}, ${b.changelog_ar ?? null}, ${'scan_pending'}, ${null}, ${null}::timestamptz,
        ${b.depends_on ?? null}::text[], ${b.conflicts ?? null}::text[], ${b.settings_snapshot ? JSON.stringify(b.settings_snapshot) : null}::jsonb, ${b.reason}) AS id`);
    return { id: rows[0]!.id, scan_status: 'scan_pending' };
  }

  /**
   * POST /settings/marketplace/releases/package (multipart: file = the package, meta = JSON metadata).
   * The real scan: the server hashes the bytes (that hash is the fingerprint), scans them with clamd,
   * stores them encrypted through ProtectedStorage, and records the derived verdict. Infected bytes are
   * refused and nothing is recorded or stored; an unavailable scanner records scan_pending (or scan_fail,
   * by setting) with the package held encrypted until the rescan door passes it.
   */
  async recordReleasePackage(file: { path: string; size: number; originalname: string } | undefined, metaRaw: unknown): Promise<{ id: string; scan_status: string; fingerprint: string }> {
    try {
      await this.requireSystemAdmin();
      if (!file || !file.path || !file.size) {
        throw problems.validation([{ path: '/file', code: 'required', message: 'Upload the release package as the multipart field "file".' }]);
      }
      let meta: unknown = metaRaw;
      if (typeof metaRaw === 'string') {
        try { meta = JSON.parse(metaRaw); } catch { throw problems.validation([{ path: '/meta', code: 'invalid', message: 'The meta field is a JSON object.' }]); }
      }
      const b = parse(marketplaceReleasePostSchema, meta);
      const cfg = await this.quarantineCfg();
      if (file.size > cfg.marketplace_max_package_mb * 1024 * 1024) {
        throw problems.validation([{ path: '/file', code: 'file_too_large', message: `A release package may be ${cfg.marketplace_max_package_mb} MB at most (Settings > File protection).` }]);
      }
      // Streamed from the private temp file the upload gate wrote (Strix 2026-12-18): the
      // package is hashed, scanned and stored encrypted without ever being held whole in
      // process memory, however large it is up to the 512 MB ceiling.
      const fingerprint = await new Promise<string>((resolve, reject) => {
        const hash = createHash('sha256');
        let seen = 0;
        const src = createReadStream(file.path);
        src.on('data', (c: Buffer) => { seen += c.length; hash.update(c); });
        src.on('error', reject);
        src.on('end', () => (seen === file.size ? resolve(hash.digest('hex')) : reject(new Error('package size changed while hashing'))));
      });
      const scanner = scannerFromConfig(this.config.scan);
      const verdict = await scanStream(scanner, () => createReadStream(file.path));
      if (verdict.status === 'infected') {
        throw problems.validation([{ path: '/file', code: 'malware', message: `The virus scan found malware (${verdict.signature}): the release was not recorded.` }]);
      }
      const scanStatus = verdict.status === 'clean' ? 'scan_pass' : cfg.marketplace_scan_failure;
      const scanResult = verdict.status === 'clean'
        ? `clamd: clean, sha256 ${fingerprint}, ${file.size} bytes`
        : `clamd: no verdict (${verdict.reason}); held encrypted for rescan`;
      const key = newObjectKey('imports');
      // Envelope verdict mirrors ProtectedStorage.put(): no scanner configured records
      // 'clean' (scan off is a deployment choice), a configured scanner with no verdict
      // quarantines the object as 'pending_rescan' until a rescan passes.
      await this.storage.store.putFileScanned(key, file.path, file.size, verdict.status === 'clean' || !scanner ? 'clean' : 'pending_rescan');
      try {
        const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT public.admin_record_marketplace_release_v2(${b.card_key}, ${b.version}, ${key}::text, ${file.size}::bigint, ${fingerprint}::text,
            ${b.compat_min ?? null}, ${b.compat_max ?? null}, ${b.changelog_en ?? null}, ${b.changelog_ar ?? null},
            ${scanStatus}::text, ${scanResult}::text, ${b.depends_on ?? null}::text[], ${b.conflicts ?? null}::text[],
            ${b.settings_snapshot ? JSON.stringify(b.settings_snapshot) : null}::jsonb, ${b.reason}::text) AS id`);
        return { id: rows[0]!.id, scan_status: scanStatus, fingerprint };
      } catch (e) {
        await this.storage.store.remove(key).catch((err: unknown) => { console.warn('[p1] marketplace-requests.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
        throw e;
      }
    } finally {
      // The private temp directory (and the plaintext package in it) never outlives the request.
      if (file?.path) await fs.rm(dirname(file.path), { recursive: true, force: true }).catch((err: unknown) => { console.warn('[p1] marketplace-requests.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
  }

  /** POST /settings/marketplace/releases/:id/rescan (System Admin, reason, audited): re-scan the stored package bytes. */
  async rescanRelease(id: string, body: unknown): Promise<{ id: string; scan_status: string }> {
    await this.requireSystemAdmin();
    const b = parse(marketplaceReleaseRescanSchema, body ?? {});
    const rid = parse(uuidSchema, id);
    const rows = await this.db.tx.$queryRaw<{ package_storage_key: string | null; package_sha256: string | null }[]>(
      Prisma.sql`SELECT * FROM public.admin_marketplace_release_package(${rid}::uuid)`);
    const pkg = rows[0];
    if (!pkg) throw problems.notFound();
    if (!pkg.package_storage_key) {
      throw problems.validation([{ path: '/file', code: 'package_required', message: 'This release has no stored package to scan: record it again with the package upload.' }]);
    }
    // Streamed in two passes (hash, then scan): a 512 MB package is never held whole in
    // process memory on rescan either, and a quarantined (pending_rescan) package can be
    // rescanned at all — the download path refuses it, this admin door is the way out.
    if (pkg.package_sha256) {
      const hash = createHash('sha256');
      for await (const c of await this.storage.store.readPlainStream(pkg.package_storage_key)) {
        hash.update(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
      }
      if (hash.digest('hex') !== pkg.package_sha256) {
        throw problems.validation([{ path: '/file', code: 'package_hash_mismatch', message: 'The stored package does not match its recorded fingerprint: it was not rescanned.' }]);
      }
    }
    const plain = await this.storage.store.readPlainStream(pkg.package_storage_key);
    const verdict = await scanStream(scannerFromConfig(this.config.scan), () => plain);
    const cfg = await this.quarantineCfg();
    const scanStatus = verdict.status === 'clean' ? 'scan_pass' : verdict.status === 'infected' ? 'scan_fail' : cfg.marketplace_scan_failure;
    const scanResult = verdict.status === 'clean' ? 'clamd rescan: clean'
      : verdict.status === 'infected' ? `clamd rescan: ${verdict.signature} FOUND`
      : `clamd rescan: no verdict (${verdict.reason})`;
    const out = await this.db.tx.$queryRaw<{ j: { id: string; scan_status: string } }[]>(Prisma.sql`
      SELECT public.admin_marketplace_release_rescan(${rid}::uuid, ${scanStatus}::text, ${scanResult}::text, ${b.reason}::text) AS j`);
    return out[0]!.j;
  }

  /** PUT /settings/marketplace/releases/:id/enabled (System Admin, reason, If-Match, compatibility-checked, audited) */
  async setReleaseEnabled(id: string, ifMatch: string | undefined, body: unknown) {
    await this.requireSystemAdmin();
    const b = parse(marketplaceReleaseEnabledSchema, body);
    const rows = await this.db.tx.$queryRaw<{ j: { row_version: number } }[]>(Prisma.sql`
      SELECT public.admin_set_marketplace_release_enabled(${parse(uuidSchema, id)}::uuid, ${b.enabled}::boolean, ${b.reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
    return rows[0]!.j;
  }
}
