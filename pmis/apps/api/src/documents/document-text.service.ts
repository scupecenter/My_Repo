import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { SyslogService } from '../auth/syslog.service';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../logs/context';
import { DbService, Tx } from '../db/db.service';
import { JobRunsService } from '../logs/job-runs.service';
import { RegistersService } from '../registers/registers.service';
import { extractText } from './text-extract';
import { ocrKindOf, ocrLangsFrom, ocrWorkerFactory, pdfPageRenders } from './ocr-extract';
import { StorageService } from './storage.service';

export const TEXT_INDEX_EVERY_MS = 5 * 60 * 1000;
export const TEXT_INDEX_BATCH = 20;

interface OcrConfigJson { enabled: boolean; langs: string; max_pages: number; max_mb: number; batch: number; options_version: number }
interface Pending { file_id: string; storage_key: string; original_name: string; mime_type: string; size_bytes: bigint | number }

/**
 * Indexing of document contents for global search (item 12, contract 0.15.104). It runs off the request path, so an upload is never slower:
 * a timer takes the current, clean-scan files that have no text yet (new uploads and the backfill of old files are the same query), reads their bytes
 * (read only) and writes the text through the definer door document_text_put. Nothing else is written; files are never changed.
 * Runs only when JOBS_ENABLED is on. Each run is a job_runs row.
 */
@Injectable()
export class DocumentTextService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('DocumentText');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly storage: StorageService,
    private readonly db: DbService,
    private readonly runs: JobRunsService,
    private readonly registers: RegistersService,
    private readonly syslog: SyslogService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => { void this.indexBatch().then(() => this.ocrBatch()).catch((e: unknown) => this.log.warn(`document_text failed: ${e instanceof Error ? e.message : 'error'}`)); }, TEXT_INDEX_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One batch. Returns how many files were indexed and how many ended in a failure status. Skips quietly when nothing is pending. */
  async indexBatch(limit = TEXT_INDEX_BATCH): Promise<{ done: number; failed: number }> {
    if (this.busy) return { done: 0, failed: 0 };
    this.busy = true;
    try {
      const rows = await this.db.client.$queryRaw<Pending[]>(Prisma.sql`SELECT * FROM document_text_pending(${limit}::int)`);
      if (rows.length === 0) return { done: 0, failed: 0 };
      const id = await this.runs.start('document_text_index');
      let done = 0, failed = 0;
      for (const r of rows) {
        let res: { status: string; text: string };
        try {
          const bytes = await this.storage.store.readPlain(r.storage_key);
          res = await extractText(bytes, r.original_name, r.mime_type);
        } catch {
          res = { status: 'failed', text: '' };
        }
        await this.db.client.$executeRaw(Prisma.sql`SELECT document_text_put(${r.file_id}::uuid, ${res.status}::text, ${res.text}::text)`);
        if (res.status === 'failed') failed++; else done++;
      }
      await this.runs.finish(id, failed > 0 ? 'failed' : 'ok', done, failed > 0 ? `${failed} file(s) could not be read for indexing` : null, { indexed: done, failed });
      return { done, failed };
    } finally {
      this.busy = false;
    }
  }

  /** Runs a read inside a transaction that carries the signed job context of the OCR pass. */
  private inJob<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('document_ocr'));
  /** The OCR doors (9428) run only in a signed job context: one short transaction per call, with via = job and the job name. */
  private asJob<T>(name: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
      await this.runs.context(tx, name);
      return fn(tx);
    });
  }

  /**
   * OCR pass (the second half of N-090, migration 0892): when the System Admin switch documents.ocr_enabled is on, the
   * clean-scan image files whose text row is unsupported or empty, and the clean-scan PDF files without a text layer
   * (status empty), are read once with OCR and the found text goes through document_ocr_put into document_texts, so global
   * search finds scanned documents. Off by default; off means no file is read for OCR at all. One tesseract worker per
   * batch. Runs at the tail of indexBatch, off the request path.
   */
  async ocrBatch(limit?: number): Promise<{ done: number; failed: number }> {
    // the switch and the options (migration 1471: languages, pages per file, largest file, files per run; the defaults are the values used before)
    // migration 1471: the config door answers a signed-in session or the signed context of this job (job_name document_ocr)
    const cfgRows = await this.inJob((tx) => tx.$queryRaw<{ c: OcrConfigJson }[]>`SELECT document_ocr_config() AS c`);
    const cfg = cfgRows[0]?.c;
    if (!cfg?.enabled) return { done: 0, failed: 0 };
    const rows = await this.inJob((tx) => tx.$queryRaw<Pending[]>(Prisma.sql`SELECT * FROM document_ocr_pending(${limit ?? cfg.batch}::int)`));
  async ocrBatch(limit = TEXT_INDEX_BATCH): Promise<{ done: number; failed: number }> {
    const on = await this.asJob('document_text', (tx) => tx.$queryRaw<{ v: boolean }[]>`SELECT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'documents.ocr_enabled'), false) AS v`);
    if (!on[0]?.v) return { done: 0, failed: 0 };
    const rows = await this.asJob('document_text', (tx) => tx.$queryRaw<Pending[]>(Prisma.sql`SELECT * FROM document_ocr_pending(${limit}::int)`));
    if (rows.length === 0) return { done: 0, failed: 0 };
    const id = await this.runs.start('document_ocr');
    const langs = ocrLangsFrom(cfg.langs);
    const maxBytes = cfg.max_mb * 1024 * 1024;
    let worker: Awaited<ReturnType<typeof ocrWorkerFactory>>;
    try {
      worker = await ocrWorkerFactory(langs);
    } catch (e) {
      // the language data cannot be loaded (the vendored eng and ara files under assets/ocr are missing or unreadable): not a crash, an
      // admin-visible System Log error, and the pending rows stay pending for the next pass
      await this.runs.finish(id, 'skipped', 0, 'ocr language data unavailable', null);
      await this.syslog.write('error', 'OCR pass skipped: the language data could not be loaded. The packaged eng.traineddata.gz and ara.traineddata.gz under apps/api/assets/ocr are missing or unreadable; reinstall the package or set PMIS_OCR_LANG_PATH to a folder that holds them.', { error: e instanceof Error ? e.message : String(e) });
      return { done: 0, failed: 0 };
    }
    let done = 0, failed = 0;
    try {
      for (const r of rows) {
        let res: { status: string; text: string };
        try {
          const kind = ocrKindOf(r.original_name, r.mime_type);
          const bytes = await this.storage.store.readPlain(r.storage_key);
          if (kind === null || Number(r.size_bytes) > maxBytes) res = { status: 'empty', text: '' };
          else if (kind === 'pdf') {
            // a scanned PDF has no text layer: its first pages (the option max_pages) are rendered to images and each is read
            const pages = await pdfPageRenders(bytes, cfg.max_pages);
            const parts: string[] = [];
            for (const page of pages) {
              const text = await worker.recognize(page);
              if (text) parts.push(text);
            }
            res = parts.length ? { status: 'done', text: parts.join(' ') } : { status: 'empty', text: '' };
          } else {
            const text = await worker.recognize(bytes);
            res = text ? { status: 'done', text } : { status: 'empty', text: '' };
          }
        } catch (e) {
          res = { status: 'empty', text: '' };
          failed++;
          if (e instanceof Error && e.name === 'OcrTimeout') {
            // a call that ran past OCR_TIMEOUT_MS may still hold the worker: replace it for the rest of the batch
            await worker.terminate();
            try { worker = await ocrWorkerFactory(langs); } catch { res = { status: 'empty', text: '' }; await this.db.client.$executeRaw(Prisma.sql`SELECT document_ocr_put(${r.file_id}::uuid, ${res.status}::text, ${res.text}::text)`); break; }
          }
        }
        await this.asJob('document_text', (tx) => tx.$executeRaw(Prisma.sql`SELECT document_ocr_put(${r.file_id}::uuid, ${res.status}::text, ${res.text}::text)`));
        if (res.status === 'done') done++;
      }
    } finally {
      await worker.terminate();
    }
    await this.runs.finish(id, failed > 0 ? 'failed' : 'ok', done, failed > 0 ? `${failed} file(s) could not be read for OCR` : null, { ocr_done: done, failed });
    return { done, failed };
  }

  /** The System Admin switch for the OCR pass (the SQL door checks the right, needs a reason and If-Match, and audits the change). */
  async setOcrEnabled(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<unknown> {
    const version = parseIfMatch(ifMatch);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean() }).strict(), raw);
    return this.registers.call<unknown>(auth, Prisma.sql`SELECT admin_save_document_ocr(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS r`);
  }

  /**
   * The OCR options (migration 1471): languages, pages per file, largest file, files per run. A System Admin saves them with a reason and the options
   * version (If-Match); the SQL door checks the right, validates and audits. The switch itself stays with setOcrEnabled.
   */
  async setOcrOptions(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<unknown> {
    const version = parseIfMatch(ifMatch);
    const { reason, ...patch } = parse(z.object({
      reason: z.string().trim().min(3).max(1000),
      langs: z.string().max(20).optional(),
      max_pages: z.number().optional(),
      max_mb: z.number().optional(),
      batch: z.number().optional(),
    }).strict(), raw);
    return this.registers.call<unknown>(auth, Prisma.sql`SELECT admin_save_document_ocr_options(${JSON.stringify(patch)}::jsonb, ${reason}::text, ${version}::int) AS r`);
  }

  /** Settings > Documents > Search index (System Admin only; the SQL door checks). */
  status(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT document_text_status_json() AS r`);
  }
}
