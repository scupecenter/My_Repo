import { Injectable, StreamableFile } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { AnnouncementsService } from '../announcements/announcements.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { DailyPlanService } from '../daily-plan/daily-plan.service';
import { ZipService } from '../documents/zip.service';
import { LogsService } from '../logs/logs.service';
import { MasterImportService } from '../master-import/master-import.service';
import { MediaExportService } from '../media/media-export.service';
import { EXPORT_KINDS, EXPORT_KIND_MAP, doorKindOf, type ExportKind, type ExportJobKind } from './kinds';
import { MasterExportService } from './master-export.service';

/** The job row of `document_export_jobs` as the door lists it (the internal kind lives in `scope.kind`). */
interface DoorJobRow {
  id: string;
  scope: { kind?: ExportJobKind; export_kind?: string | null } | null;
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  file_count: number | null;
  size_bytes: string | number | null;
  error: string | null;
  created_at: Date;
  finished_at: Date | null;
  expires_at: Date | null;
}

export interface DoorJobDto {
  id: string;
  kind: string;
  status: string;
  progress: number;
  created_at: Date;
  finished_at: Date | null;
  result?: { export_id: string; file_count: number | null; size_bytes: number | null; expires_at: Date | null; download_path: string };
  error?: { title: string; status: number; code: string; detail?: string };
}

/** A sync kind answers with the file itself, as its own endpoint does today. */
export interface DoorFile {
  file: StreamableFile | Buffer;
  name: string;
  contentType: string;
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const JOB_KINDS: ExportJobKind[] = ['master_export', 'zip_export', 'media_export', 'audit_export', 'security_export'];

/**
 * U-07 (contract 0.15.4231): the dispatch of the one export door. The door validates the kind against the
 * registry (`kinds.ts`) and hands the work to the existing service of the kind; the permission, owner, lock,
 * audit and expiry behaviour of each kind is the service's own and is not changed here.
 */
@Injectable()
export class ExportDoorService {
  constructor(
    private readonly db: DbService,
    private readonly master: MasterExportService,
    private readonly zip: ZipService,
    private readonly media: MediaExportService,
    private readonly logs: LogsService,
    private readonly dash: DashboardService,
    private readonly plan: DailyPlanService,
    private readonly mi: MasterImportService,
    private readonly announcements: AnnouncementsService,
  ) {}

  /** `GET /exports/kinds`: the registry as the door serves it (any signed-in user; modules and formats only). */
  kinds(): { items: ExportKind[] } {
    return { items: [...EXPORT_KINDS] };
  }

  private static body(raw: unknown): { kind: string; format?: string; params: Record<string, unknown> } {
    const b = (raw ?? {}) as Record<string, unknown>;
    if (typeof b.kind !== 'string' || !EXPORT_KIND_MAP.has(b.kind)) {
      throw problems.validation([{ path: '/kind', code: 'unknown_kind', message: `kind is one of: ${EXPORT_KINDS.map((k) => k.key).join(', ')}.` }]);
    }
    if (b.format !== undefined && typeof b.format !== 'string') throw problems.validation([{ path: '/format', code: 'type', message: 'format is a string.' }]);
    if (b.params !== undefined && (typeof b.params !== 'object' || b.params === null || Array.isArray(b.params))) {
      throw problems.validation([{ path: '/params', code: 'type', message: 'params is an object: the kind’s own body or query.' }]);
    }
    return { kind: b.kind, format: b.format as string | undefined, params: (b.params ?? {}) as Record<string, unknown> };
  }

  /**
   * `POST /exports`: start the kind. An async kind answers with its job DTO (202), a sync kind with its file.
   * `params` is the kind's own body or query, validated by the existing handler exactly as today.
   */
  async start(
    auth: AuthContext,
    raw: unknown,
    idemKey: string | undefined,
    requestId: string | undefined,
    onStarted: (go: () => void) => void,
  ): Promise<{ mode: 'async'; job: unknown } | { mode: 'sync'; file: DoorFile }> {
    const { kind, format, params } = ExportDoorService.body(raw);
    const def = EXPORT_KIND_MAP.get(kind) as ExportKind;
    if (format && def.formats && !def.formats.includes(format)) {
      throw problems.validation([{ path: '/format', code: 'unsupported', message: `format is one of: ${def.formats.join(', ')}.` }]);
    }
    switch (kind) {
      case 'master':
        return { mode: 'async', job: await this.master.start(auth, params, idemKey, onStarted) };
      case 'weekly_pack':
        return { mode: 'async', job: await this.master.start(auth, { ...params, pack: true, ...(format ? { format } : {}) }, idemKey, onStarted) };
      case 'site_pack': {
        const siteId = params.site_id;
        if (typeof siteId !== 'string' || !uuidSchema.safeParse(siteId).success) {
          throw problems.validation([{ path: '/params/site_id', code: 'required', message: 'The site pack needs the site id.' }]);
        }
        return { mode: 'async', job: await this.master.start(auth, { site_pack: { site_id: siteId, ...(params.parts ? { parts: params.parts } : {}) } }, idemKey, onStarted) };
      }
      case 'zip':
        return { mode: 'async', job: await this.zip.start(auth, params, idemKey, onStarted) };
      case 'media':
        return { mode: 'async', job: await this.media.start(auth, params, idemKey, onStarted) };
      case 'audit_log':
        return { mode: 'async', job: await this.logs.startExport(auth, 'audit_export', params, idemKey, onStarted) };
      case 'security_log':
        return { mode: 'async', job: await this.logs.startExport(auth, 'security_export', params, idemKey, onStarted) };
      case 'dashboard': {
        const f = await this.dash.export(auth, params);
        return { mode: 'sync', file: { file: f.body, name: f.filename, contentType: f.contentType } };
      }
      case 'daily_plan': {
        const f = await this.plan.export(params);
        return { mode: 'sync', file: { file: f.buffer, name: f.fileName, contentType: XLSX_MIME } };
      }
      case 'error_report': {
        const runId = params.run_id;
        if (typeof runId !== 'string' || !uuidSchema.safeParse(runId).success) {
          throw problems.validation([{ path: '/params/run_id', code: 'required', message: 'The error report needs the import run id.' }]);
        }
        const q = { ...params };
        delete q.run_id;
        const f = await this.mi.exportReport(auth, runId, q);
        return { mode: 'sync', file: { file: f.buffer, name: f.name, contentType: XLSX_MIME } };
      }
      case 'announcement_answers': {
        const annId = params.announcement_id;
        if (typeof annId !== 'string' || !uuidSchema.safeParse(annId).success) {
          throw problems.validation([{ path: '/params/announcement_id', code: 'required', message: 'The answers export needs the announcement id.' }]);
        }
        const f = await this.announcements.exportCsv(auth, annId, requestId);
        return { mode: 'sync', file: { file: f.file, name: f.name, contentType: 'text/csv; charset=utf-8' } };
      }
      default:
        throw problems.validation([{ path: '/kind', code: 'unknown_kind', message: 'Unknown export kind.' }]);
    }
  }

  private toDto(j: DoorJobRow): DoorJobDto {
    const dto: DoorJobDto = { id: j.id, kind: doorKindOf(j.scope), status: j.status, progress: Number(j.progress), created_at: j.created_at, finished_at: j.finished_at };
    if (j.status === 'done') {
      dto.result = { export_id: j.id, file_count: j.file_count, size_bytes: j.size_bytes === null ? null : Number(j.size_bytes), expires_at: j.expires_at, download_path: `/exports/${j.id}/download` };
    }
    if (j.status === 'failed') dto.error = { title: 'The export failed', status: 500, code: 'internal_error', detail: j.error ?? undefined };
    return dto;
  }

  /**
   * `GET /exports`: the caller's own jobs across every async kind (the owner read of
   * `docs/spec/export-owner-checks.md`: own rows only), same purge, expiry and cursor paging as the Master list.
   */
  async list(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: DoorJobDto[]; page: { limit: number; next_cursor: string | null } }> {
    const limit = parseLimit(typeof q.limit === 'string' ? q.limit : undefined);
    const cursor = decodeCursor(typeof q.cursor === 'string' ? q.cursor : undefined, 2);
    const kindFilter = typeof q.kind === 'string' && EXPORT_KIND_MAP.has(q.kind) ? (EXPORT_KIND_MAP.get(q.kind) as ExportKind).job_kind : null;
    const rows = await this.db.tx.$queryRaw<DoorJobRow[]>(Prisma.sql`
      SELECT id, scope, status, progress, file_count, size_bytes, error, created_at, finished_at, expires_at
      FROM document_export_jobs
      WHERE requested_by = ${auth.user.id}::uuid AND scope ->> 'kind' = ANY (${JOB_KINDS}::text[]) AND purged_at IS NULL
        AND (expires_at IS NULL OR expires_at > now() - interval '1 day')
        ${kindFilter ? Prisma.sql`AND scope ->> 'kind' = ${kindFilter}` : Prisma.empty}
        ${cursor ? Prisma.sql`AND (created_at, id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)` : Prisma.empty}
      ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: page.map((j) => this.toDto(j)), page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.created_at.toISOString(), last.id]) : null } };
  }

  /**
   * `GET /exports/{id}/download`: one download route for every async kind. The job's own service answers, so
   * the per-kind owner rule and audit row stay exactly what they are today (Master, media and the log exports:
   * the requester only; the documents zip: the requester or a System Admin).
   */
  async download(auth: AuthContext, rawId: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    const id = uuidSchema.safeParse(rawId).success ? rawId : null;
    const rows = id
      ? await this.db.tx.$queryRaw<{ kind: string | null }[]>(Prisma.sql`SELECT scope ->> 'kind' AS kind FROM document_export_jobs WHERE id = ${id}::uuid AND purged_at IS NULL`)
      : [];
    switch (rows[0]?.kind) {
      case 'master_export':
        return this.master.download(auth, rawId);
      case 'zip_export':
        return this.zip.download(auth, rawId);
      case 'media_export':
        return this.media.download(auth, rawId);
      case 'audit_export':
        return this.logs.downloadExport(auth, 'audit_export', rawId);
      case 'security_export':
        return this.logs.downloadExport(auth, 'security_export', rawId);
      default:
        throw problems.notFound('The export does not exist.');
    }
  }
}
