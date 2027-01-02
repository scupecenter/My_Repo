import { Injectable, Logger, StreamableFile, type OnModuleInit } from '@nestjs/common';
import { fileLimit } from '../file-limits/file-limits';
import { Prisma } from '../generated/prisma/client';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { SyslogService } from '../auth/syslog.service';
import { StepUpService } from '../auth/step-up.service';
import { IdempotencyService } from '../db/idempotency.service';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { attachmentHeader, safePart } from '../documents/naming';
import { StorageService, newObjectKey } from '../documents/storage.service';
import { applyContext } from '../common/context';
import { addZipStream, csvCell, openZipFile, scanPartition, uniqueZipPath } from '../common/zip-file';
import { MediaService, type MediaRow } from './media.service';

/**
 * No hard ceiling on a selection, on users or on sites (BUILD-B3): the count and size protections are admin settings only
 * (Settings > Data > Files and exports limits, and Settings > Documents > Media), each 0 = unlimited and 0 by default.
 * The selection is resolved and written in internal batches, streamed file by file into the zip, so memory never holds
 * the whole export; the batch size is an implementation detail, never a user-visible limit.
 */
const BATCH = 500;

const body = z.object({
  items: z.array(z.object({ kind: z.enum(['document_file', 'snag_photo']), id: z.guid() }).strict()).min(1),
}).strict();

type Item = { kind: 'document_file' | 'snag_photo'; id: string };
const dedupe = (items: Item[]): Item[] => [...new Map(items.map((i) => [`${i.kind}:${i.id}`, i])).values()];
const batches = <T,>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / BATCH) }, (_, i) => xs.slice(i * BATCH, (i + 1) * BATCH));

interface JobRow {
  id: string; requested_by: string; scope: { kind: 'media_export'; items: { kind: 'document_file' | 'snag_photo'; id: string }[] };
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; progress: string | number; file_count: number | null; size_bytes: bigint | null; storage_key: string | null;
  error: string | null; created_at: Date; finished_at: Date | null; expires_at: Date | null;
}

export interface MediaExportDto {
  id: string; kind: 'media_export'; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; progress: number;
  result?: { export_id: string; file_count: number | null; size_bytes: number | null; expires_at: Date | null; download_path: string };
  error?: { title: string; status: number; code: string; detail?: string };
  created_at: Date; finished_at: Date | null;
}

const MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic', 'image/tiff': 'tif', 'application/pdf': 'pdf' };
const extOf = (r: MediaRow): string => {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(r.name ?? '');
  return (m?.[1] ?? MIME_EXT[r.mime_type] ?? 'bin').toLowerCase();
};

/**
 * Export of a selection from the Media gallery (agreed design: zip with an index CSV, audited, step-up protected; count/size protections are admin settings only, 0 = unlimited by default, no hard ceiling).
 * A background job on the existing job table (document_export_jobs, scope.kind = media_export; no new table): the request checks that every
 * chosen item is visible to the caller in the gallery, the step-up and any admin-set size protection (Settings > Documents > Media, `export_max_mb`, 0 = unlimited) and returns a job;
 * the worker runs with the requester's own context and writes `SITE/NAME` entries plus `index.csv` to object storage; the download is audited and
 * lasts 7 days. Files that wait for the virus scan are left out and listed in the index, like the document zip. The audit rows reuse the document
 * zip actions (document_zip_start, document_zip_download) with entity media_export.
 */
@Injectable()
export class MediaExportService implements OnModuleInit {
  private readonly log = new Logger('MediaExport');
  private readonly started = new Set<string>();
  private readonly running = new Set<Promise<void>>();

  constructor(
    private readonly db: DbService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly idem: IdempotencyService,
    private readonly syslog: SyslogService,
    private readonly stepUp: StepUpService,
  ) {}

  /** Resumable: a job left queued/running by a stopped API process is picked
   * up again at start-up (stale rows only, see media_export_pending_jobs);
   * the selection is re-resolved under the requester's own context, so RLS
   * and gallery visibility are revalidated exactly as at start. */
  onModuleInit(): void {
    void this.resumePending().catch((e) => this.log.warn(`media export resume: ${e instanceof Error ? e.message : String(e)}`));
  }

  async resumePending(): Promise<number> {
    const rows = await this.db.client.$queryRaw<{ id: string; requested_by: string }[]>(
      Prisma.sql`SELECT id::text AS id, requested_by::text AS requested_by FROM public.media_export_pending_jobs()`);
    for (const r of rows) this.schedule(r.id, r.requested_by);
    return rows.length;
  }

  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running]);
  }

  private toDto(j: JobRow): MediaExportDto {
    const dto: MediaExportDto = { id: j.id, kind: 'media_export', status: j.status, progress: Number(j.progress), created_at: j.created_at, finished_at: j.finished_at };
    if (j.status === 'done') dto.result = { export_id: j.id, file_count: j.file_count, size_bytes: j.size_bytes === null ? null : Number(j.size_bytes), expires_at: j.expires_at, download_path: `/media/exports/${j.id}/download` };
    if (j.status === 'failed') dto.error = { title: 'The export failed', status: 500, code: 'internal_error', detail: j.error ?? undefined };
    if (j.status === 'cancelled') dto.error = { title: 'The export was cancelled', status: 409, code: 'cancelled' };
    return dto;
  }

  async start(auth: AuthContext, raw: unknown, idemKey: string | undefined, onStarted: (fn: () => void) => void): Promise<MediaExportDto> {
    const input = parse(body, raw);
    const items = dedupe(input.items);
    const maxItems = fileLimit('media_export_max_items');
    if (maxItems > 0 && items.length > maxItems) throw problems.validation([{ path: '/items', code: 'too_big', message: `At most ${maxItems} items in one export (Settings > Data > Files and exports limits; 0 there means unlimited).` }]);
    const cfg = await this.media.config();
    if (!cfg.enabled) throw problems.notFound();
    await this.stepUp.require(auth);
    const scope = { kind: 'media_export' as const, items };
    return this.idem.run(auth.user.id, 'startMediaExport', idemKey, scope, async () => {
      let missing = 0;
      let total = 0n;
      for (const batch of batches(items)) {
        const rows = await this.media.resolve(batch);
        const seen = new Set(rows.map((r) => `${r.kind}:${r.id}`));
        missing += batch.filter((i) => !seen.has(`${i.kind}:${i.id}`)).length;
        for (const r of rows) total += BigInt(r.size_bytes);
      }
      if (missing > 0) throw problems.validation([{ path: '/items', code: 'not_visible', message: `${missing} chosen item(s) are not in your gallery. Reload and choose again.` }]);
      if (cfg.export_max_mb > 0 && total > BigInt(cfg.export_max_mb) * 1024n * 1024n) {
        throw problems.validation([{ path: '/items', code: 'export_too_large', message: `The selection is larger than the export limit of ${cfg.export_max_mb} MB (Settings > Documents > Media; 0 there means unlimited). Choose fewer items.` }]);
      }
      const r = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT doc_job_create(${JSON.stringify(scope)}::jsonb)::text AS id`);
      const id = (r[0] as { id: string }).id;
      await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_audit('document_zip_start', 'media_export', ${id}::text, NULL, NULL, ${JSON.stringify({ kind: 'media_export', item_count: items.length, size_bytes: total.toString(), limit_mb: cfg.export_max_mb, max_items: maxItems })}::jsonb)`);
      onStarted(() => this.schedule(id, auth.user.id));
      return { id, kind: 'media_export', status: 'queued', progress: 0, created_at: new Date(), finished_at: null } as MediaExportDto;
    });
  }

  private schedule(jobId: string, userId: string): void {
    if (this.started.has(jobId)) return;
    this.started.add(jobId);
    const p = this.work(jobId, userId).catch((e) => this.log.warn(`media export ${jobId}: ${e instanceof Error ? e.message : String(e)}`)).finally(() => { this.running.delete(p); this.started.delete(jobId); });
    this.running.add(p);
  }

  private async inContext<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    return this.db.client.$transaction(
      async (tx) => {
        await applyContext(tx, { ip: null, userAgent: null, requestId: null, userId });
        return this.db.runIn(tx, fn);
      },
      { maxWait: 10_000, timeout: 600_000 },
    );
  }

  private async work(jobId: string, userId: string): Promise<void> {
    await new Promise((r) => setTimeout(r, 25)); // let the request transaction that created the job finish committing
    let key: string | null = null;
    let tmp: string | null = null;
    try {
      const job = await this.inContext(userId, async () => {
        const rows = await this.db.tx.$queryRaw<JobRow[]>(Prisma.sql`SELECT * FROM document_export_jobs WHERE id = ${jobId}::uuid`);
        if (rows[0] && rows[0].status !== 'cancelled') await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${jobId}::uuid, 'running', 0, NULL, NULL, NULL, NULL)`);
        return rows[0];
      });
      if (!job || job.scope?.kind !== 'media_export' || job.status === 'cancelled') return;
      tmp = join(tmpdir(), `pmis-media-${jobId}.zip`);
      const indexTmp = join(tmpdir(), `pmis-media-${jobId}-index.csv`);
      try {
        await this.inContext(userId, async () => {
          const items = dedupe(job.scope.items);
          const { zip, finish } = openZipFile(tmp as string);
          const indexOut = createWriteStream(indexTmp, { mode: 0o600 });
          const indexDone = new Promise<void>((res, rej) => { indexOut.on('finish', res); indexOut.on('error', rej); });
          const head = ['path', 'kind', 'site_code', 'type_code', 'state', 'uploaded_at', 'size_bytes', 'original_name', 'note'];
          indexOut.write('\uFEFF' + head.map(csvCell).join(',') + '\r\n');
          const used = new Set<string>();
          const skippedIds: string[] = [];
          let includedCount = 0;
          let done = 0;
          for (const batch of batches(items)) {
            const resolved = await this.media.resolve(batch);
            const byKey = new Map(resolved.map((r) => [`${r.kind}:${r.id}`, r]));
            const rows = batch.map((i) => byKey.get(`${i.kind}:${i.id}`)).filter((r): r is MediaRow => r !== undefined);
            const states = this.storage.meta.scanStates ? await this.storage.meta.scanStates(rows.map((r) => r.storage_key ?? '')) : new Map<string, string>();
            const part = scanPartition(rows, states, (r) => r.storage_key ?? '');
            for (const r of part.included.filter((x) => x.storage_key)) {
              const day = r.uploaded_at.toISOString().slice(0, 10).replace(/-/g, '');
              const folder = safePart(r.site_code ?? 'NO_SITE');
              const name = `${safePart(r.type_code)}_${day}_${r.id.slice(0, 8)}.${extOf(r)}`;
              const path = uniqueZipPath(used, folder, name);
              await addZipStream(zip, path, await this.storage.store.get(r.storage_key as string));
              indexOut.write([path, r.kind, r.site_code, r.type_code, r.state, r.uploaded_at.toISOString(), Number(r.size_bytes), r.name, ''].map(csvCell).join(',') + '\r\n');
              includedCount++;
            }
            for (const r of part.skipped) {
              indexOut.write(['', r.kind, r.site_code, r.type_code, r.state, r.uploaded_at.toISOString(), Number(r.size_bytes), r.name, 'left out: waits for the virus scan'].map(csvCell).join(',') + '\r\n');
              skippedIds.push(r.id);
            }
            done += batch.length;
            await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${jobId}::uuid, 'running', ${done / items.length}::numeric, NULL, NULL, NULL, NULL)`);
          }
          if (includedCount === 0) { indexOut.end(); await indexDone; throw new Error('no files'); }
          indexOut.end();
          await indexDone;
          await addZipStream(zip, 'index.csv', createReadStream(indexTmp));
          await finish();
          const size = (await fs.stat(tmp as string)).size;
          key = newObjectKey('exports');
          await this.storage.store.putFile(key, tmp as string, size);
          await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${jobId}::uuid, 'done', 1, ${includedCount}::int, ${size}::bigint, ${key}::text, NULL)`);
          if (skippedIds.length > 0) {
            await this.db.tx.$executeRaw(Prisma.sql`SELECT log_audit_write('document_zip_skipped_unscanned', 'media_export', ${jobId}::text, NULL,
              ${JSON.stringify({ skipped_ids: skippedIds })}::jsonb, 'files that wait for the virus scan are left out of a media export')`);
          }
        });
      } finally {
        await fs.rm(indexTmp, { force: true }).catch((e) => { this.log.warn(`media export ${jobId}: index cleanup failed: ${e instanceof Error ? e.message : String(e)}`); });
      }
    } catch (e) {
      // Cooperative cancellation: doc_job_update refuses to move a cancelled
      // job, which aborts the batch loop; that is not a failure.
      const cur = await this.inContext(userId, async () => {
        const rows = await this.db.tx.$queryRaw<JobRow[]>(Prisma.sql`SELECT * FROM document_export_jobs WHERE id = ${jobId}::uuid`);
        return rows[0];
      }).catch((e) => { this.log.warn(`media export ${jobId}: cancel-state read failed: ${e instanceof Error ? e.message : String(e)}`); return undefined; });
      if (cur?.status === 'cancelled') return;
      const msg = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      if (key) await this.storage.store.remove(key).catch((e) => { this.log.warn(`media export ${jobId}: partial object cleanup failed: ${e instanceof Error ? e.message : String(e)}`); });
      await this.inContext(userId, async () => {
        await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${jobId}::uuid, 'failed', NULL, NULL, NULL, NULL, ${msg.slice(0, 300)}::text)`);
      }).catch((e) => { this.log.warn(`media export ${jobId}: fail-state write failed: ${e instanceof Error ? e.message : String(e)}`); });
      await this.syslog.write('error', 'media export failed', { job_id: jobId, error: msg });
    } finally {
      if (tmp) await fs.rm(tmp, { force: true }).catch((e) => { this.log.warn(`media export ${jobId}: temp cleanup failed: ${e instanceof Error ? e.message : String(e)}`); });
    }
  }

  private async own(auth: AuthContext, rawId: string): Promise<JobRow> {
    if (!uuidSchema.safeParse(rawId).success) throw problems.notFound('The export does not exist.');
    const rows = await this.db.tx.$queryRaw<JobRow[]>(Prisma.sql`SELECT * FROM document_export_jobs WHERE id = ${rawId}::uuid`);
    const j = rows[0];
    if (!j || j.scope?.kind !== 'media_export' || j.requested_by !== auth.user.id) throw problems.notFound('The export does not exist.');
    return j;
  }

  async job(auth: AuthContext, rawId: string): Promise<MediaExportDto> {
    return this.toDto(await this.own(auth, rawId));
  }

  /** Cancellable by the requester only (own job, RLS + requested_by): a
   * queued job never starts, a running job stops at its next batch update
   * because doc_job_update refuses to move a cancelled (terminal) job. */
  async cancel(auth: AuthContext, rawId: string): Promise<MediaExportDto> {
    const j = await this.own(auth, rawId);
    if (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') {
      throw new ProblemException(409, 'invalid_transition', { detail: `The export is ${j.status}.` });
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${j.id}::uuid, 'cancelled', NULL, NULL, NULL, NULL, NULL)`);
    await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_audit('document_zip_cancel', 'media_export', ${j.id}::text, NULL, NULL,
      ${JSON.stringify({ kind: 'media_export' })}::jsonb)`);
    return this.toDto({ ...j, status: 'cancelled', finished_at: new Date() });
  }

  async download(auth: AuthContext, rawId: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    const j = await this.own(auth, rawId);
    if (j.status !== 'done' || !j.storage_key) throw new ProblemException(409, 'invalid_transition', { detail: `The export is ${j.status}.` });
    if (j.expires_at && j.expires_at.getTime() < Date.now()) throw new ProblemException(410, 'export_expired', { detail: 'The export has expired: start it again.' });
    const name = `PMIS_Media_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.zip`;
    await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_audit('document_zip_download', 'media_export', ${j.id}::text, NULL, NULL,
      ${JSON.stringify({ export_id: j.id, download_name: name, file_count: j.file_count, size_bytes: j.size_bytes === null ? null : Number(j.size_bytes) })}::jsonb)`);
    return {
      file: new StreamableFile(await this.storage.store.get(j.storage_key), { type: 'application/zip', disposition: attachmentHeader(name), length: Number(j.size_bytes) }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    };
  }
}
