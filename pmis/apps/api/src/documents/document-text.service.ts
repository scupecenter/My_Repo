import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { problems } from '../common/problem';
import { APP_CONFIG, AppConfig } from '../config/config';
import { SyslogService } from '../auth/syslog.service';
import { DbService, Tx } from '../db/db.service';
import { JobRunsService } from '../jobs/job-runs.service';
import { gated } from '../jobs/job-gate';
import { DbCallService } from '../db/db-call.service';
import { extractText } from './text-extract';
import { OCR_MAX_BYTES, ocrWorkerFactory, pdfPageRenders } from './ocr-extract';
import { StorageService } from './storage.service';
import { scanGateVerdict } from './scan-connectors.rules';

const TEXT_INDEX_EVERY_MS = 5 * 60 * 1000;
const TEXT_INDEX_BATCH = 20;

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
    private readonly dbCall: DbCallService,
    private readonly syslog: SyslogService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => { void gated(this.db, 'document_text_index', () => this.indexBatch()).then(() => gated(this.db, 'document_ocr', () => this.ocrBatch())).catch((e: unknown) => this.log.warn(`document_text failed: ${e instanceof Error ? e.message : 'error'}`)); }, TEXT_INDEX_EVERY_MS);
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

  /** The OCR doors (9428) run only in a signed job context: one short transaction per call, with via = job and the job name. */
  private asJob<T>(name: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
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
  async ocrBatch(limit = TEXT_INDEX_BATCH): Promise<{ done: number; failed: number }> {
    // Package 30: OCR runs only through Settings documents.scan_connectors
    // (enabled + ocr_enabled + packaged languages, Test fingerprint
    // enforced at this runtime gate). The legacy documents.ocr_enabled
    // switch alone no longer activates OCR.
    const cfgRows = await this.asJob('document_text', (tx) => tx.$queryRaw<{ cfg: Record<string, unknown> | null }[]>`
      SELECT (SELECT s.value FROM public.settings s WHERE s.key = 'documents.scan_connectors') AS cfg`);
    const cfg = cfgRows[0]?.cfg ?? {};
    const legacyRows = await this.asJob('document_text', (tx) => tx.$queryRaw<{ cfg: Record<string, unknown> | null }[]>`
      SELECT (SELECT s.value FROM public.settings s WHERE s.key = 'documents.ocr_enabled') AS cfg`);
    const legacyCfg = legacyRows[0]?.cfg as { enabled?: unknown } | boolean | null;
    const legacyOn = legacyCfg === true || (typeof legacyCfg === 'object' && legacyCfg?.enabled === true);
    const boundOn = legacyOn && cfg.ocr_enabled === true && scanGateVerdict(cfg).ok;
    if (!boundOn) return { done: 0, failed: 0 };
    const languages = Array.isArray(cfg.languages)
      ? (cfg.languages as string[]).filter((l) => l === 'ara' || l === 'eng') : undefined;
    if (!languages || languages.length === 0) return { done: 0, failed: 0 };
    const rows = await this.asJob('document_text', (tx) => tx.$queryRaw<Pending[]>(Prisma.sql`SELECT * FROM document_ocr_pending(${limit}::int)`));
    if (rows.length === 0) return { done: 0, failed: 0 };
    const id = await this.runs.start('document_ocr');
    let worker: Awaited<ReturnType<typeof ocrWorkerFactory>>;
    try {
      worker = await ocrWorkerFactory(languages);
    } catch (e) {
      // the language data cannot be loaded (the vendored eng and ara files under assets/ocr are missing or unreadable): not a crash, an
      // admin-visible System Log error, and the pending rows stay pending for the next pass
      await this.runs.finish(id, 'skipped', 0, 'ocr language data unavailable', null);
      await this.syslog.write('error', 'OCR pass skipped: the language data could not be loaded. The packaged eng.traineddata.gz and ara.traineddata.gz under apps/api/assets/ocr are missing or unreadable; reinstall the package.', { reason: e instanceof Error ? e.message.split('\n')[0] : 'unknown' });
      return { done: 0, failed: 0 };
    }
    let done = 0, failed = 0;
    try {
      for (const r of rows) {
        let res: { status: string; text: string };
        try {
          const bytes = await this.storage.store.readPlain(r.storage_key);
          if (Number(r.size_bytes) > OCR_MAX_BYTES) res = { status: 'empty', text: '' };
          else if (r.mime_type === 'application/pdf') {
            // a scanned PDF has no text layer: its pages are rendered to images and each is read (first pages only)
            const pages = await pdfPageRenders(bytes);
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
        } catch {
          res = { status: 'empty', text: '' };
          failed++;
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

  /**
   * The System Admin switch for the OCR pass (the SQL door checks the right,
   * needs a reason and If-Match, and audits the change). Package 30:
   * switching it on is refused until the OCR/ClamAV connector itself is
   * enabled in Settings with OCR on and a passed Test fingerprint, so this
   * legacy door can never bypass the connector gate.
   */
  async setOcrEnabled(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<unknown> {
    const version = parseIfMatch(ifMatch);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean() }).strict(), raw);
    if (b.enabled) {
      const rows = await this.db.client.$queryRaw<{ value: Record<string, unknown> }[]>(
        Prisma.sql`SELECT value FROM public.settings WHERE key = 'documents.scan_connectors'`);
      const cfg = rows[0]?.value ?? {};
      if (cfg.ocr_enabled !== true || !scanGateVerdict(cfg).ok) {
        throw problems.validation([{ path: '/enabled', code: 'smoke_gate',
          message: 'Enable OCR in Settings > Scan connectors and pass Test Connection on that exact configuration first.' }]);
      }
    }
    return this.dbCall.call<unknown>(auth, Prisma.sql`SELECT admin_save_document_ocr(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS r`);
  }

  /** Settings > Documents > Search index (System Admin only; the SQL door checks). */
  status(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.dbCall.call<Record<string, unknown>>(auth, Prisma.sql`SELECT document_text_status_json() AS r`);
  }
}
