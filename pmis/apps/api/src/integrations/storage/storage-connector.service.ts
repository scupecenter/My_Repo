/**
 * Storage connector service (package 27: S3 / MinIO, migration 12732;
 * package 50: Azure Blob / Google Cloud Storage / WebDAV; package 59:
 * FTP / SFTP).
 *
 * One door for every storage operation, whatever the driver: resolve the
 * framework connection, prove the smoke gate passed on this exact
 * configuration fingerprint and is still fresh, decrypt the sealed
 * credential inside the process, run the native driver client, and record
 * the delivery (intfw_events + automation_event_outbox, deduped). A failure
 * after the client's retries is recorded as a failed delivery (dead-letter)
 * and rethrown as a plain problem; secrets, signatures and bodies never
 * reach logs or responses.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { parseEncKey } from '../../common/totp';
import { ProblemException, problems } from '../../common/problem';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { DbDoorService } from '../../platform/db-door';
import { makeVault } from '../framework/secret-vault';
import { buildStorageClient } from './storage-clients';
import { StorageError, type StorageClient } from './storage-driver';
import {
  STORAGE_SECRET_HINTS, applyFieldMap, conflictVerdict, isStorageTemplate,
  parseStorageConfig, parseStorageSecret, quarantineKey, quarantineStamp,
  storageGateVerdict,
  type AnyStorageConfig, type FieldMapEntry, type StorageDriver,
} from './storage-connector';

type Json = Record<string, unknown>;

export interface ResolvedStorage {
  key: string;
  driver: StorageDriver;
  templateKey: string;
  config: AnyStorageConfig;
  /** Bucket / container / collection / base-path label (never a secret). */
  container: string;
  client: StorageClient;
}

@Injectable()
export class StorageConnectorService {
  private readonly log = new Logger('StorageConnector');
  constructor(
    private readonly doorSvc: DbDoorService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    return (await this.doorSvc.callJSavepoint('storage_connector_call', sql) as Json | null) ?? {};
  }

  private vault() {
    return makeVault(this.config.fileEnc, parseEncKey(this.config.totpEncKey));
  }

  private build(key: string, cfg: Json, secretEnc: unknown): ResolvedStorage {
    const parsed = parseStorageConfig(cfg);
    if ('error' in parsed) {
      throw problems.validation([{ path: '/config', code: 'invalid', message: parsed.error }]);
    }
    let plaintext: string | null = null;
    if (typeof secretEnc === 'string' && secretEnc) {
      try {
        plaintext = this.vault().decrypt(key, secretEnc);
      } catch {
        throw new ProblemException(500, 'internal_error', {
          detail: 'The stored storage secret cannot be read with the configured keys.',
        });
      }
    }
    const credential = parseStorageSecret(parsed.config.driver, plaintext);
    if (!credential) {
      throw problems.validation([{
        path: '/secret', code: 'invalid',
        message: 'Store the sealed storage credential in Settings first: '
          + STORAGE_SECRET_HINTS[parsed.config.driver],
      }]);
    }
    return {
      key,
      driver: parsed.config.driver,
      templateKey: parsed.config.templateKey,
      config: parsed.config,
      container: parsed.config.container,
      client: buildStorageClient(parsed.config, credential),
    };
  }

  private gate(row: Json): void {
    const verdict = storageGateVerdict({
      enabled: row.enabled === true,
      smokeStatus: typeof row.smoke_status === 'string' ? row.smoke_status : null,
      smokeAt: typeof row.smoke_at === 'string' ? row.smoke_at : null,
      smokeConfigHash: typeof row.smoke_config_hash === 'string' ? row.smoke_config_hash : null,
      config: (row.config as Json | null) ?? {},
    });
    if (!verdict.ok) {
      throw problems.validation([{ path: '/enabled', code: 'smoke_gate', message: verdict.reason }]);
    }
  }

  /**
   * The document store connection, or null when no storage connection is
   * enabled with a fresh passed smoke gate (documents then stay on local
   * disk). Resolution failure is a refusal, never a silent fallback, when a
   * connection claims the document store but its gate is stale.
   */
  async resolveDocumentStore(): Promise<ResolvedStorage | null> {
    // No catch: a failed resolution must refuse, never masquerade as
    // "no storage connection" and silently fall back to local disk.
    const row = await this.door(Prisma.sql`SELECT storage_connector_document_store_json() AS j`);
    if (row.found !== true || typeof row.key !== 'string') return null;
    this.gate(row);
    return this.build(row.key, (row.config as Json | null) ?? {}, row.secret_enc);
  }

  /** Admin operations resolve through the framework door (admin.settings). */
  async resolveForAdmin(key: string): Promise<ResolvedStorage> {
    const row = await this.door(Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`);
    if (row.found !== true) throw problems.notFound();
    const cfg = (row.config as Json | null) ?? {};
    if (!isStorageTemplate(cfg.template_key)) {
      throw problems.validation([{
        path: '/config/template_key', code: 'invalid',
        message: 'This connection is not a storage connection.',
      }]);
    }
    const health = await this.door(Prisma.sql`SELECT intfw_health_json(${key}::text) AS j`);
    const conn = (health.connection as Json | undefined) ?? {};
    this.gate({
      enabled: row.enabled, config: cfg,
      smoke_status: conn.smoke_status, smoke_at: conn.smoke_at,
      smoke_config_hash: conn.smoke_config_hash,
    });
    return this.build(key, cfg, row.secret_enc);
  }

  private dedupe(key: string, op: string, objectKey: string, marker: string): string {
    const hash = createHash('sha256').update(`${key}|${op}|${objectKey}|${marker}`).digest('hex').slice(0, 32);
    return `storage-delivery:${key}:${op}:${hash}`;
  }

  private async record(
    key: string, op: string, status: 'ok' | 'failed',
    detail: Json, dedupe: string, reason: string,
  ): Promise<void> {
    // The delivery log is part of the operation (point 7): a failure to
    // record is surfaced, never swallowed, so no operation runs unlogged.
    await this.door(Prisma.sql`SELECT storage_connector_event(${key}::text,
      ${`storage_${op}`}::text, ${status}::text, ${JSON.stringify(detail)}::jsonb,
      ${dedupe}::text, ${reason}::text) AS j`);
  }

  /** Run one operation with delivery logging and dead-letter on failure. */
  async run<T>(
    resolved: ResolvedStorage, op: string, objectKey: string, reason: string,
    fn: (client: StorageClient) => Promise<T>, marker = '',
  ): Promise<T> {
    const dedupe = this.dedupe(resolved.key, op, objectKey, marker);
    try {
      const out = await fn(resolved.client);
      await this.record(resolved.key, op, 'ok',
        { key: resolved.key, driver: resolved.driver, object_key: objectKey, container: resolved.container },
        dedupe, reason);
      return out;
    } catch (e) {
      const detail = e instanceof StorageError
        ? { key: resolved.key, driver: resolved.driver, object_key: objectKey, code: e.code, status: e.status }
        : { key: resolved.key, driver: resolved.driver, object_key: objectKey, code: 'error' };
      await this.record(resolved.key, op, 'failed', detail, `${dedupe}:dead`, reason)
        .catch((e2: unknown) => this.log.error(
          `storage ${op} failure record ${resolved.key}: ${e2 instanceof Error ? e2.message : 'failed'}`));
      if (e instanceof StorageError) {
        throw new ProblemException(e.status === 403 || e.status === 401 ? 422 : 502,
          e.status === 403 || e.status === 401 ? 'validation_failed' : 'internal_error',
          { detail: e.message });
      }
      throw e;
    }
  }

  async list(key: string, prefix: string, reason: string): Promise<Json> {
    const r = await this.resolveForAdmin(key);
    const objects = await this.run(r, 'list', prefix, reason, (c) => c.listAll(prefix));
    return { key, driver: r.driver, container: r.container, bucket: r.container, count: objects.length, items: objects };
  }

  async put(key: string, objectKey: string, body: Buffer, contentType: string,
    metadata: Record<string, string>, reason: string): Promise<Json> {
    const r = await this.resolveForAdmin(key);
    const marker = createHash('sha256').update(body).digest('hex');
    const out = await this.run(r, 'put', objectKey, reason,
      (c) => c.put(objectKey, body, contentType, metadata), marker);
    return { key, object_key: objectKey, etag: out.etag, size_bytes: body.length };
  }

  async head(key: string, objectKey: string, reason: string): Promise<Json> {
    const r = await this.resolveForAdmin(key);
    const out = await this.run(r, 'head', objectKey, reason, (c) => c.head(objectKey));
    if (!out) throw problems.notFound();
    return { key, object_key: objectKey, ...out };
  }

  async remove(key: string, objectKey: string, reason: string): Promise<Json> {
    const r = await this.resolveForAdmin(key);
    await this.run(r, 'delete', objectKey, reason, (c) => c.remove(objectKey));
    return { key, object_key: objectKey, deleted: true };
  }

  async copy(key: string, sourceKey: string, targetKey: string, reason: string): Promise<Json> {
    const r = await this.resolveForAdmin(key);
    const out = await this.run(r, 'copy', targetKey, reason, (c) => c.copy(sourceKey, targetKey));
    return { key, source_key: sourceKey, object_key: targetKey, etag: out.etag };
  }

  /** Inbound mirror read (cursor pagination, admin.settings view). */
  async objects(key: string, after: string | null, limit: number): Promise<Json> {
    return this.door(Prisma.sql`SELECT storage_connector_objects_json(
      ${key}::text, ${after}::text, ${limit}::int) AS j`);
  }

  /**
   * Inbound sync: list the whole container prefix (continuation pagination),
   * map fields (custom metadata included), apply the conflict policy and
   * upsert the local mirror through the audited door. Objects that vanished
   * from the container are stamped deleted, never hard-deleted, so the mirror
   * stays a read-only history.
   */
  async inboundSync(key: string, reason: string): Promise<Json> {
    const r = await this.resolveForAdmin(key);
    if (!r.config.inboundEnabled) {
      throw problems.validation([{
        path: '/config/inbound_enabled', code: 'invalid',
        message: 'Inbound sync is off for this storage connection.',
      }]);
    }
    const row = await this.door(Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`);
    const cfg = (row.config as Json | null) ?? {};
    const fieldMap = (Array.isArray(cfg.field_map) ? cfg.field_map : []) as FieldMapEntry[];
    const objects = await this.run(r, 'inbound_list', '', reason, (c) => c.listAll(''));
    const counts = { create: 0, update: 0, unchanged: 0, conflict: 0, skip: 0, rejected: 0 };
    const seen = new Set<string>();
    // Existing mirror etags, cursor-paginated without a fixed cap.
    const local = new Map<string, string | null>();
    let after: string | null = null;
    for (;;) {
      const page = await this.objects(key, after, 1000);
      const items = Array.isArray(page.items) ? (page.items as Json[]) : [];
      for (const item of items) {
        if (typeof item.object_key === 'string') {
          local.set(item.object_key, typeof item.etag === 'string' ? item.etag : null);
        }
      }
      const next = typeof page.next_after === 'string' ? page.next_after : null;
      if (items.length === 0 || !next || next === after) break;
      after = next;
    }
    const nativeSources = new Set(
      ['object_key', 'etag', 'size_bytes', 'last_modified', 'storage_class',
        'content_type']);
    const needsHead = fieldMap.some((e) => !nativeSources.has(e.source));
    for (const o of objects) {
      seen.add(o.key);
      const record: Record<string, unknown> = {
        object_key: o.key, etag: o.etag, size_bytes: o.size,
        last_modified: o.lastModified, storage_class: o.storageClass,
      };
      let contentType: string | null = null;
      if (needsHead) {
        // Custom metadata (x-amz-meta-* and equivalents) lives on HEAD:
        // fetch it so field mapping covers custom fields, not only native.
        const head = await r.client.head(o.key).catch((e: unknown) => {
          this.log.warn(`storage inbound head ${key} ${o.key}: `
            + `${e instanceof StorageError ? e.code : 'failed'}; object rejected, not mapped without its metadata`);
          return null;
        });
        if (!head) { counts.rejected += 1; continue; }
        if (head) {
          contentType = head.contentType;
          record.content_type = head.contentType;
          for (const [k, v] of Object.entries(head.metadata)) record[k] = v;
        }
      }
      const mapped = fieldMap.length > 0 ? applyFieldMap(fieldMap, record) : { values: record, unmapped: [] };
      if ('error' in mapped) { counts.rejected += 1; continue; }
      const verdict = conflictVerdict(
        r.config.conflictPolicy,
        local.has(o.key) ? { etag: local.get(o.key) ?? null } : null, o.etag);
      counts[verdict] += 1;
      await this.door(Prisma.sql`SELECT storage_connector_object_upsert(${key}::text,
        ${JSON.stringify({
          object_key: o.key, verdict, etag: o.etag, size_bytes: o.size,
          content_type: contentType, last_modified: o.lastModified,
          mapped: mapped.values, metadata: record,
        })}::jsonb, ${reason}::text) AS j`);
    }
    let deleted = 0;
    for (const objectKey of local.keys()) {
      if (seen.has(objectKey)) continue;
      deleted += 1;
      await this.door(Prisma.sql`SELECT storage_connector_object_upsert(${key}::text,
        ${JSON.stringify({
          object_key: objectKey, verdict: 'deleted', etag: local.get(objectKey) ?? null,
          size_bytes: 0, content_type: null, last_modified: null, mapped: {}, metadata: {},
        })}::jsonb, ${reason}::text) AS j`);
    }
    return { key, driver: r.driver, container: r.container, bucket: r.container, listed: objects.length, ...counts, deleted };
  }

  /**
   * Data-reset quarantine inside the container: copy each key under
   * .pre-reset-<stamp>/ then delete the original, through the storage
   * client. A missing key is reported missing; a refused key is left in
   * place. Nothing is hard-deleted without its quarantine copy.
   */
  async quarantine(
    resolved: ResolvedStorage, keys: string[], reason: string,
  ): Promise<{ stamp: string; results: { storage_key: string; outcome: string; detail: string | null }[] }> {
    const stamp = quarantineStamp();
    const results: { storage_key: string; outcome: string; detail: string | null }[] = [];
    const lines: string[] = [];
    for (const key of keys) {
      try {
        const head = await resolved.client.head(key);
        if (!head) {
          const quarantined = await resolved.client.head(quarantineKey(stamp, key));
          if (quarantined) {
            results.push({ storage_key: key, outcome: 'moved', detail: 'found in the quarantine' });
            lines.push(`MOVED ${key}`);
          } else {
            results.push({ storage_key: key, outcome: 'missing', detail: null });
            lines.push(`MISSING ${key}`);
          }
          continue;
        }
        await this.run(resolved, 'quarantine_copy', key, reason,
          (c) => c.copy(key, quarantineKey(stamp, key)), stamp);
        await this.run(resolved, 'quarantine_delete', key, reason,
          (c) => c.remove(key), stamp);
        results.push({ storage_key: key, outcome: 'moved', detail: null });
        lines.push(`MOVED ${key}`);
      } catch (e) {
        const code = e instanceof StorageError ? e.code : 'error';
        results.push({ storage_key: key, outcome: 'refused', detail: `the move failed (${code}): left in place` });
        lines.push(`REFUSED ${key} (the move failed): left in place`);
      }
    }
    if (lines.length > 0) {
      await this.run(resolved, 'quarantine_manifest', `.pre-reset-${stamp}.manifest`,
        reason, (c) => c.put(`.pre-reset-${stamp}.manifest`,
          Buffer.from(`${lines.join('\n')}\n`, 'utf8'), 'text/plain'), stamp)
        .catch((e: unknown) => this.log.error(
          `storage quarantine manifest ${resolved.key} ${stamp}: ${e instanceof Error ? e.message : 'failed'}`));
    }
    return { stamp, results };
  }
}
