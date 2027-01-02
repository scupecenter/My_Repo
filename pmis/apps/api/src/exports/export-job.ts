import { Logger, StreamableFile } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { RateLimiter } from '../auth/rate-limiter';
import type { AuthContext } from '../auth/auth.types';
import { SyslogService } from '../auth/syslog.service';
import { applyContext, jobContext } from '../common/context';
import { limit } from '../common/ops-limits';
import { ProblemException, problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { IdempotencyService } from '../db/idempotency.service';
import { attachmentHeader } from '../documents/naming';
import { StorageService } from '../documents/storage.service';
import { loadRegisterMaps, type RegisterMap } from '../master-import/register-sheets';
import { exportCursorClause, exportPage, exportPageQuery } from './export-page';

// Re-exported so subclasses declare their Nest constructor (design:paramtypes
// for the shared trio) without duplicating this import header.
export { AccessService, DbService, IdempotencyService, RateLimiter, StorageService, SyslogService };

/** The document_export_jobs row every export kind shares; each kind narrows `scope`. */
export interface ExportJobRow {
  id: string;
  requested_by: string;
  scope: { kind: string };
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: string | number;
  file_count: number | null;
  size_bytes: bigint | null;
  storage_key: string | null;
  error: string | null;
  created_at: Date;
  finished_at: Date | null;
  expires_at: Date | null;
}

/**
 * The one export-job owner (Master and PMO exports): the shared injected
 * services, the running-job set, the register maps, the per-minute rate
 * limit, the job-context transaction, progress, the owner-only list and
 * download doors and the DTO tail, exactly as each service did inline.
 * Each kind keeps its own scope, parts, file name, audit detail and work.
 */
export abstract class ExportJobService {
  protected readonly log: Logger;
  private readonly running = new Set<Promise<void>>();
  private maps: Map<string, RegisterMap> | null = null;

  protected constructor(
    protected readonly db: DbService,
    protected readonly access: AccessService,
    protected readonly storage: StorageService,
    protected readonly idem: IdempotencyService,
    protected readonly syslog: SyslogService,
    protected readonly limiter: RateLimiter,
    private readonly kind: string,
    logName: string,
  ) {
    this.log = new Logger(logName);
  }

  /** Waits for the jobs started by this process (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running]);
  }

  protected registerMaps(): Map<string, RegisterMap> {
    if (!this.maps) {
      try {
        this.maps = new Map(loadRegisterMaps().map((m) => [m.register, m]));
      } catch {
        this.maps = new Map();
      }
    }
    return this.maps;
  }

  protected async rateLimit(auth: AuthContext): Promise<void> {
    const perMinute = limit('rate.export_per_minute'); // 0913 (S-3)
    if (perMinute > 0) {
      const wait = await this.limiter.hit(`export:${auth.user.id}`, perMinute);
      if (wait > 0) {
        await this.syslog.write('warn', 'export_rate_limited', { limit: perMinute }, auth.user.id);
        throw new ProblemException(429, 'rate_limited', { detail: 'Too many exports were started in the last minute. Try again later.', headers: { 'Retry-After': String(wait) }, commit: true });
      }
    }
  }

  protected async today(): Promise<string> {
    return (await this.db.tx.$queryRaw<{ d: string }[]>(Prisma.sql`SELECT cal_today()::text AS d`))[0]?.d ?? new Date().toISOString().slice(0, 10);
  }

  protected scheduleWork(id: string, label: string, work: () => Promise<void>): void {
    const p = work().catch((e) => this.log.warn(`${label} ${id}: ${e instanceof Error ? e.message : String(e)}`)).finally(() => this.running.delete(p));
    this.running.add(p);
  }

  /** A transaction that carries the requester's verified context, exactly like a request (via = job). */
  protected inContext<T>(auth: AuthContext, fn: () => Promise<T>, timeout = 30_000): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, { ...jobContext(this.kind), userId: auth.user.id, sessionId: auth.session?.id });
      return this.db.runIn(tx, fn);
    }, { maxWait: 10_000, timeout });
  }

  /** Progress in its own short transaction, so the dialog sees it while the long read runs. */
  protected async progress(id: string, auth: AuthContext, value: number): Promise<void> {
    await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, { ...jobContext(this.kind), userId: auth.user.id, sessionId: auth.session?.id });
      await tx.$executeRaw(Prisma.sql`SELECT doc_job_update(${id}::uuid, 'running', ${Math.min(0.99, value)}::numeric, NULL, NULL, NULL, NULL)`);
    }, { maxWait: 10_000, timeout: 10_000 }).catch(() => undefined);
  }

  /** The DTO tail every export job answers with. */
  protected jobDtoTail(j: ExportJobRow): Record<string, unknown> {
    return {
      row_count: j.status === 'done' ? j.file_count : null,
      expires_at: j.status === 'done' ? j.expires_at : null,
      progress: Number(j.progress),
      ...(j.status === 'failed' && j.error ? { error: j.error } : {}),
    };
  }

  /** Each kind's job DTO; the list door below is the one owner. */
  protected abstract jobDto(j: ExportJobRow): Record<string, unknown>;

  /** The caller's own exports of this kind, newest first (only the requester sees a job). */
  async list(
    auth: AuthContext,
    q: Record<string, unknown>,
  ): Promise<{ items: unknown[]; page: { limit: number; total: number; next_cursor: string | null } }> {
    return this.listJobs(auth, q, (j) => this.jobDto(j));
  }

  protected async listJobs<J extends ExportJobRow>(
    auth: AuthContext,
    q: Record<string, unknown>,
    toDto: (j: J) => Record<string, unknown>,
  ): Promise<{ items: unknown[]; page: { limit: number; total: number; next_cursor: string | null } }> {
    const { limit: pageLimit, cursor } = exportPageQuery(q);
    const scope = Prisma.sql`requested_by = ${auth.user.id}::uuid AND scope ->> 'kind' = ${this.kind} AND purged_at IS NULL
        AND (expires_at IS NULL OR expires_at > now() - interval '1 day')`;
    const rows = await this.db.tx.$queryRaw<J[]>(Prisma.sql`
      SELECT * FROM document_export_jobs
      WHERE ${scope}
        ${exportCursorClause(cursor)}
      ORDER BY created_at DESC, id DESC LIMIT ${pageLimit + 1}`);
    const counted = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM document_export_jobs WHERE ${scope}`);
    return exportPage(rows, pageLimit, toDto, counted[0]?.n ?? 0);
  }

  /** The requester's own finished job only (anyone else: 404), before the audit and the first byte. */
  protected async ownedJob<J extends ExportJobRow>(auth: AuthContext, rawId: string): Promise<J> {
    if (!uuidSchema.safeParse(rawId).success) throw problems.notFound('The export does not exist.');
    const rows = await this.db.tx.$queryRaw<J[]>(Prisma.sql`SELECT * FROM document_export_jobs WHERE id = ${rawId}::uuid`);
    const j = rows[0];
    if (!j || j.scope?.kind !== this.kind || j.requested_by !== auth.user.id) throw problems.notFound('The export does not exist.');
    if (j.status !== 'done' || !j.storage_key) throw new ProblemException(409, 'invalid_transition', { detail: `The export is ${j.status}.` });
    if ((j.expires_at && j.expires_at.getTime() < Date.now()) || (j as unknown as { purged_at: Date | null }).purged_at) {
      throw new ProblemException(410, 'export_expired', { detail: 'The export has expired: start it again.' });
    }
    return j;
  }

  protected async downloadFile(j: ExportJobRow, name: string, mime: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    return {
      file: new StreamableFile(await this.storage.store.get(j.storage_key as string), {
        type: mime, disposition: attachmentHeader(name), length: Number(j.size_bytes),
      }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    };
  }
}
