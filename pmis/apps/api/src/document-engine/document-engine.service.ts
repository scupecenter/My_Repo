import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, StreamableFile } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { applyContext, jobContext } from '../common/context';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { ExportDoorService } from '../exports/export-door.service';
import { ExportSchedulesService } from '../exports/export-schedules.service';
import { ImportProfileRegistry } from '../imports/import-runner';
import type { UploadedFile } from '../imports/upload.interceptor';
import { JobRunsService } from '../jobs/job-runs.service';
import { MasterImportService } from '../master-import/master-import.service';
import { TEMPLATE_KINDS } from '../template-engine/template-engine';
import { ImportService } from '../templates/import.service';
import { TemplatesService } from '../templates/templates.service';
import {
  canTransition, cleanCell, closestOptions, DOCUMENT_ENGINE_BOUNDS, LEGACY_DOORS, mapColumns, nextRun,
  normalizeDocumentEngineSettings, scheduleIntervalHours, summarizeDiff,
  type DocumentEngineSettings, type JobKind, type JobStage, type ScheduleRule, type WizardColumn,
} from './document-engine.rules';

const reason = z.string().trim().min(3).max(1000);
const numIn = (key: string) => z.number().int().min(DOCUMENT_ENGINE_BOUNDS[key]![0]).max(DOCUMENT_ENGINE_BOUNDS[key]![1]);
const settingsSchema = z.object({
  reason,
  enabled: z.boolean(), template_generation: z.boolean(), import_enabled: z.boolean(),
  master_import_enabled: z.boolean(), export_enabled: z.boolean(), scheduled_exports_enabled: z.boolean(),
  unattended_schedules: z.boolean(), require_preview_before_apply: z.boolean(), require_approval: z.boolean(),
  allow_rollback: z.boolean(), rollback_window_hours: numIn('rollback_window_hours'),
  mapping_wizard_enabled: z.boolean(), mapping_min_score_percent: numIn('mapping_min_score_percent'),
  cleanup_whitespace: z.boolean(), cleanup_dates: z.boolean(), cleanup_lists: z.boolean(),
  max_preview_rows: numIn('max_preview_rows'), max_schedules_per_user: numIn('max_schedules_per_user'),
  schedule_min_interval_hours: numIn('schedule_min_interval_hours'),
  audit_retention_days: numIn('audit_retention_days'), job_retention_days: numIn('job_retention_days'),
  notify_on_done: z.boolean(), notify_on_failure: z.boolean(),
}).strict();

const scheduleSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(200),
  export_kind: z.string().trim().regex(/^[a-z][a-z0-9_.-]{1,79}$/),
  format: z.string().trim().min(1).max(20).optional(),
  params: z.record(z.string(), z.unknown()).default({}),
  cadence: z.enum(['daily', 'weekly', 'monthly']),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59).default(0),
  weekday: z.number().int().min(0).max(6).optional(),
  month_day: z.number().int().min(1).max(28).optional(),
  tz_offset_minutes: z.number().int().min(-720).max(840).default(120),
  enabled: z.boolean().default(true),
  unattended: z.boolean().default(true),
}).strict();

const columnSchema = z.object({
  code: z.string().trim().min(1).max(120),
  header: z.string().trim().min(1).max(300),
  type: z.string().trim().min(1).max(60).default('text'),
  options: z.array(z.string().max(300)).max(500).optional(),
}).strict();
const mappingSchema = z.object({
  columns: z.array(columnSchema).min(1).max(400),
  source_headers: z.array(z.string().max(300)).min(1).max(400),
  aliases: z.record(z.string(), z.array(z.string().max(300)).max(50)).default({}),
}).strict();
const cleanupSchema = z.object({
  columns: z.array(columnSchema).min(1).max(400),
  rows: z.array(z.array(z.unknown()).max(400)).max(1000),
}).strict();

interface ScheduleRow {
  id: string; name: string; export_kind: string; format: string | null; params: Record<string, unknown>;
  cadence: ScheduleRule['cadence']; hour: number; minute: number; weekday: number | null;
  month_day: number | null; tz_offset_minutes: number; enabled: boolean; unattended: boolean;
  next_run_at: string; owner_id: string; version: number;
}

const TICK_MS = 5 * 60 * 1000;

/**
 * Unified Document & Template Engine (item 05, migration 12703): the one
 * lifecycle in front of every register template, import, master import and
 * export. It owns no workbook, guard or register write of its own: template
 * generation is TemplatesService.download (system-generated, signed identity
 * and structure, values-only return), upload/preview/approve/apply/rollback
 * are ImportService (the guarded pipeline: security check, staged preview
 * diff, submit/decisions inside the request transaction, undo), the Master
 * comparison is MasterImportService, and every export — immediate or
 * scheduled — starts through ExportDoorService so each kind keeps its own
 * permission, owner, audit and expiry rules. This service adds the unified
 * job record and audit trail (document_engine_jobs/audit), the complete
 * settings, the mapping/cleanup wizard preview, and scheduled exports of any
 * door kind (document_engine_schedules) run unattended as their owner.
 * Every legacy door stays exactly as it was; this is a facade, not a fork.
 */
@Injectable()
export class DocumentEngineService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('DocumentEngine');
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<number> | null = null;

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly templates: TemplatesService,
    private readonly imports: ImportService,
    private readonly masterImport: MasterImportService,
    private readonly exportDoor: ExportDoorService,
    private readonly exportSchedules: ExportSchedulesService,
    private readonly importProfiles: ImportProfileRegistry,
    private readonly runs: JobRunsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.runDueSchedules().catch((e: unknown) => {
      this.log.warn(`scheduled exports: ${e instanceof Error ? e.message : String(e)}`);
    }), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // -------------------------------------------------------------- settings
  async settings(): Promise<DocumentEngineSettings & { version: number; can_edit: boolean }> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number; can_edit: boolean } }[]>(
      Prisma.sql`SELECT document_engine_settings_json() AS j`);
    const j = rows[0]!.j;
    return { ...normalizeDocumentEngineSettings(j), version: j.version, can_edit: j.can_edit };
  }

  async saveSettings(ifMatch: string | undefined, raw: unknown): Promise<DocumentEngineSettings & { version: number; can_edit: boolean }> {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(settingsSchema, raw);
    const { reason: why, ...value } = b;
    const rows = await this.call<{ j: Record<string, unknown> & { version: number; can_edit: boolean } }>(
      Prisma.sql`SELECT admin_set_document_engine_settings(${JSON.stringify(value)}::jsonb, ${why}::text, ${version}::int) AS j`);
    const j = rows[0]!.j;
    return { ...normalizeDocumentEngineSettings(j), version: j.version, can_edit: j.can_edit };
  }

  private async requireSwitch(key: keyof DocumentEngineSettings, label: string): Promise<DocumentEngineSettings> {
    const s = await this.settings();
    if (!s.enabled || s[key] !== true) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: `${label} is switched off by a System Admin (Settings > Data > Document engine).`,
      });
    }
    return s;
  }

  // -------------------------------------------------------------- catalogue
  /** Every register template the caller may use, plus the registries of the doors behind the engine. */
  async catalogue(auth: AuthContext): Promise<Record<string, unknown>> {
    const [templates, settings] = await Promise.all([this.templates.list(auth), this.settings()]);
    return {
      settings,
      templates: templates.items,
      import_profiles: this.importProfiles.profiles(),
      template_kinds: TEMPLATE_KINDS,
      export_kinds: this.exportDoor.kinds().items,
      legacy_doors: LEGACY_DOORS,
      lifecycle: ['generated', 'uploaded', 'security_checked', 'preview', 'awaiting_approval', 'applying', 'applied', 'exported', 'rolled_back'],
    };
  }

  // -------------------------------------------------------------- templates
  /** Generate the system template (signed identity + structure) for one register/Master/stream. */
  async generateTemplate(auth: AuthContext, templateId: string, ip: string | null, q: Record<string, unknown>): Promise<{ buffer: Buffer; fileName: string }> {
    await this.requireSwitch('template_generation', 'Template generation');
    const out = await this.templates.download(auth, templateId, ip, q);
    await this.record(auth, 'template', 'generated', 'template', templateId, templateId, out.fileName, { prefill: q.prefill ?? null });
    return out;
  }

  // -------------------------------------------------------------- imports
  /** Upload a filled template: the guarded pipeline security-checks and stages it for preview. */
  async uploadImport(auth: AuthContext, file: UploadedFile | undefined, body: unknown, requestId: string | undefined): Promise<Record<string, unknown>> {
    await this.requireSwitch('import_enabled', 'Import');
    const dto = await this.imports.upload(auth, file, body, requestId);
    const job = await this.record(auth, 'import', 'preview', 'import_batch', String(dto.id ?? ''), null,
      file?.originalname ?? 'import', { status: dto.status ?? null, security_checked: true });
    return { ...dto, document_engine_job: job };
  }

  /** Preview/diff of a staged batch: the batch, its rows (capped by settings) and the diff summary. */
  async previewImport(auth: AuthContext, id: string, q: Record<string, unknown>): Promise<Record<string, unknown>> {
    const s = await this.requireSwitch('import_enabled', 'Import');
    const batch = await this.imports.getBatchOrUpload(auth, id);
    const rows = await this.imports.listRows(auth, id, { ...q, limit: Math.min(Number(q.limit ?? s.max_preview_rows) || s.max_preview_rows, s.max_preview_rows) });
    return { batch, rows: rows.items, page: rows.page, diff: summarizeDiff(rows.items as Record<string, unknown>[]) };
  }

  /** Approve/apply: submit the staged batch into the normal entry/review flow, in the request transaction. */
  async submitImport(auth: AuthContext, id: string, ifMatch: string | undefined): Promise<Record<string, unknown>> {
    await this.requireSwitch('import_enabled', 'Import');
    const dto = await this.imports.submit(auth, id, ifMatch);
    await this.stageForRef(auth, 'import_batch', id, 'awaiting_approval', { status: dto.status ?? null });
    return dto;
  }

  /** Row decisions (approve/reject) of a submitted batch: the apply step, transactional in the pipeline. */
  async decideImport(auth: AuthContext, id: string, ifMatch: string | undefined, body: unknown): Promise<Record<string, unknown>> {
    await this.requireSwitch('import_enabled', 'Import');
    const dto = await this.imports.decide(auth, id, ifMatch, body);
    await this.stageForRef(auth, 'import_batch', id, 'applied', { status: dto.status ?? null });
    return dto;
  }

  /** Rollback: undo an applied batch through the pipeline's declared undo door (step-up inside). */
  async rollbackImport(auth: AuthContext, id: string, ifMatch: string | undefined, body: unknown): Promise<Record<string, unknown>> {
    const s = await this.requireSwitch('import_enabled', 'Import');
    if (!s.allow_rollback) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Import rollback is switched off by a System Admin (Settings > Data > Document engine).' });
    }
    const dto = await this.imports.revert(auth, id, ifMatch, body);
    await this.stageForRef(auth, 'import_batch', id, 'rolled_back', { status: dto.status ?? null, rollback_window_hours: s.rollback_window_hours });
    return dto;
  }

  // -------------------------------------------------------------- master import
  async uploadMaster(auth: AuthContext, file: UploadedFile | undefined, requestId: string | undefined): Promise<Record<string, unknown>> {
    await this.requireSwitch('master_import_enabled', 'Master import');
    const dto = await this.masterImport.upload(auth, file, requestId);
    const job = await this.record(auth, 'master_import', 'preview', 'master_import_run', String(dto.id ?? ''), null,
      file?.originalname ?? 'master import', { status: dto.status ?? null, security_checked: true });
    return { ...dto, document_engine_job: job };
  }

  async masterRun(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    await this.requireSwitch('master_import_enabled', 'Master import');
    return this.masterImport.getRun(auth, id);
  }

  async masterDiffs(auth: AuthContext, id: string, q: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.requireSwitch('master_import_enabled', 'Master import');
    const page = await this.masterImport.listDiffs(auth, id, q);
    return { ...page, diff: summarizeDiff(page.items as Record<string, unknown>[]) };
  }

  async applyMaster(auth: AuthContext, id: string, ifMatch: string | undefined, body: unknown): Promise<Record<string, unknown>> {
    await this.requireSwitch('master_import_enabled', 'Master import');
    const dto = await this.masterImport.apply(auth, id, ifMatch, body);
    await this.stageForRef(auth, 'master_import_run', id, 'applied', { status: dto.status ?? null });
    return dto;
  }

  // -------------------------------------------------------------- wizard preview
  /** Column-mapping preview (FR-16): exact, alias, then similar at the configured score. Stores nothing. */
  async mappingPreview(raw: unknown): Promise<Record<string, unknown>> {
    const s = await this.requireSwitch('mapping_wizard_enabled', 'The mapping wizard');
    const b = parse(mappingSchema, raw);
    const aliases = new Map(Object.entries(b.aliases));
    const items = mapColumns(b.columns as WizardColumn[], b.source_headers, aliases, s.mapping_min_score_percent / 100);
    return { items, matched: items.filter((i) => i.source !== null).length, unmatched: items.filter((i) => i.source === null).length };
  }

  /** Cell-cleanup preview (FR-16): whitespace, dates, numbers, yes/no and list matching, with every fix named. */
  async cleanupPreview(raw: unknown): Promise<Record<string, unknown>> {
    const s = await this.requireSwitch('mapping_wizard_enabled', 'The mapping wizard');
    const b = parse(cleanupSchema, raw);
    const opts = { whitespace: s.cleanup_whitespace, dates: s.cleanup_dates, lists: s.cleanup_lists };
    const rows = b.rows.slice(0, s.max_preview_rows).map((row) =>
      b.columns.map((col, i) => {
        const cleaned = cleanCell(col as WizardColumn, row[i] ?? null, opts);
        return {
          code: col.code, value: cleaned.value, fixes: cleaned.fixes, unmatched: cleaned.unmatched,
          ...(cleaned.unmatched && col.options?.length ? { suggestions: closestOptions(String(row[i] ?? ''), col.options) } : {}),
        };
      }));
    return { rows, truncated: b.rows.length > rows.length };
  }

  // -------------------------------------------------------------- exports
  async startExport(auth: AuthContext, body: unknown, key: string | undefined, requestId: string | undefined, onStarted: (go: () => void) => void): Promise<{ mode: 'async'; job: unknown } | { mode: 'sync'; file: { file: StreamableFile | Buffer; name: string; contentType: string } }> {
    await this.requireSwitch('export_enabled', 'Export');
    const out = await this.exportDoor.start(auth, body, key, requestId, onStarted);
    const kind = (body as { kind?: unknown } | null)?.kind;
    const refId = out.mode === 'async' ? String((out.job as { id?: unknown })?.id ?? '') : '';
    await this.record(auth, 'export', 'exported', 'export_job', refId || null, null,
      typeof kind === 'string' ? kind : 'export', { mode: out.mode });
    return out;
  }

  async listExports(auth: AuthContext, q: Record<string, unknown>): Promise<unknown> {
    await this.requireSwitch('export_enabled', 'Export');
    return this.exportDoor.list(auth, q);
  }

  async downloadExport(auth: AuthContext, id: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    await this.requireSwitch('export_enabled', 'Export');
    return this.exportDoor.download(auth, id);
  }

  // -------------------------------------------------------------- schedules
  async listSchedules(): Promise<unknown> {
    await this.requireSwitch('scheduled_exports_enabled', 'Scheduled exports');
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT document_engine_schedules_json() AS j`);
    // The legacy Master/report schedules stay visible beside the unified ones: nothing is hidden by unification.
    const legacy = await this.exportSchedules.list().catch(() => ({ items: [] as unknown[] }));
    return { items: (rows[0]!.j as { items: unknown[] }).items, legacy_export_schedules: legacy.items };
  }

  async saveSchedule(raw: unknown): Promise<unknown> {
    const s = await this.requireSwitch('scheduled_exports_enabled', 'Scheduled exports');
    const b = parse(scheduleSchema, raw);
    if (!this.exportDoor.kinds().items.some((k) => k.key === b.export_kind)) {
      throw problems.validation([{ path: '/export_kind', code: 'unknown_kind', message: `export_kind is one of: ${this.exportDoor.kinds().items.map((k) => k.key).join(', ')}.` }]);
    }
    const rule: ScheduleRule = {
      cadence: b.cadence, hour: b.hour, minute: b.minute, weekday: b.weekday,
      month_day: b.month_day, tz_offset_minutes: b.tz_offset_minutes,
    };
    if (scheduleIntervalHours(rule, new Date()) < s.schedule_min_interval_hours) {
      throw problems.validation([{ path: '/cadence', code: 'too_frequent', message: `Schedules run at most every ${s.schedule_min_interval_hours} hour(s).` }]);
    }
    const payload = { ...b, next_run_at: nextRun(rule, new Date()).toISOString() };
    const rows = await this.call<{ j: unknown }>(
      Prisma.sql`SELECT document_engine_schedule_save(${JSON.stringify(payload)}::jsonb) AS j`);
    return rows[0]!.j;
  }

  async deleteSchedule(id: string): Promise<unknown> {
    await this.requireSwitch('scheduled_exports_enabled', 'Scheduled exports');
    const rows = await this.call<{ j: unknown }>(
      Prisma.sql`SELECT document_engine_schedule_delete(${parse(z.string().uuid(), id)}::uuid) AS j`);
    return rows[0]!.j;
  }

  /** Run one schedule now, as its owner, through the export door; advances nothing. */
  async runScheduleNow(auth: AuthContext, id: string, onStarted: (go: () => void) => void): Promise<Record<string, unknown>> {
    await this.requireSwitch('scheduled_exports_enabled', 'Scheduled exports');
    const list = (await this.listSchedules()) as { items: ScheduleRow[] };
    const schedule = list.items.find((x) => x.id === id);
    if (!schedule) throw problems.notFound('This schedule does not exist.');
    const out = await this.exportDoor.start(auth,
      { kind: schedule.export_kind, format: schedule.format ?? undefined, params: schedule.params },
      `document-engine-manual-${schedule.id}-${Date.now()}`, undefined, onStarted);
    const refId = out.mode === 'async' ? String((out.job as { id?: unknown })?.id ?? '') : '';
    await this.record(auth, 'scheduled_export', 'exported', 'export_job', refId || null, null, schedule.name,
      { schedule_id: schedule.id, manual: true, mode: out.mode });
    return { schedule_id: schedule.id, mode: out.mode, job: out.mode === 'async' ? out.job : null };
  }

  /**
   * Unattended pass: each due schedule starts as its owner (job context with
   * the owner as actor, grants re-derived live by the database) through the
   * same export door, exactly like the legacy export schedules. A failure is
   * recorded on the schedule and it advances to its next run; never throws.
   */
  runDueSchedules(): Promise<number> {
    if (this.inflight) return this.inflight;
    const p = this.duePass().catch((e: unknown) => {
      this.log.warn(`document engine schedules: ${e instanceof Error ? e.message : String(e)}`);
      return 0;
    }).finally(() => { this.inflight = null; });
    this.inflight = p;
    return p;
  }

  private async duePass(): Promise<number> {
    const run = await this.runs.start('document_engine');
    try {
      const due = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('document_engine'));
        const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('sham.document_engine_schedules')) AS ok`;
        if (!lock[0]?.ok) return [] as ScheduleRow[];
        const rows = await tx.$queryRaw<{ j: ScheduleRow[] }[]>`SELECT document_engine_schedules_due() AS j`;
        return rows[0]?.j ?? [];
      }, { maxWait: 10_000, timeout: 30_000 });
      let started = 0;
      for (const schedule of due) {
        const gos: (() => void)[] = [];
        try {
          await this.db.client.$transaction(async (tx) => {
            await applyContext(tx, { ...jobContext('document_engine'), userId: schedule.owner_id });
            return this.db.runIn(tx, async () => {
              const auth = { user: { id: schedule.owner_id } } as unknown as AuthContext;
              const rule: ScheduleRule = {
                cadence: schedule.cadence, hour: schedule.hour, minute: schedule.minute,
                weekday: schedule.weekday ?? undefined, month_day: schedule.month_day ?? undefined,
                tz_offset_minutes: schedule.tz_offset_minutes,
              };
              const next = nextRun(rule, new Date()).toISOString();
              try {
                const out = await this.exportDoor.start(auth,
                  { kind: schedule.export_kind, format: schedule.format ?? undefined, params: schedule.params },
                  `document-engine-${schedule.id}-${schedule.next_run_at}`, undefined, (go) => { gos.push(go); });
                const refId = out.mode === 'async' ? String((out.job as { id?: unknown })?.id ?? '') : null;
                await this.db.tx.$queryRaw(Prisma.sql`
                  SELECT document_engine_schedule_mark(${schedule.id}::uuid, ${refId}::text, NULL, ${next}::timestamptz)`);
                await this.record(auth, 'scheduled_export', 'exported', 'export_job', refId, null, schedule.name,
                  { schedule_id: schedule.id, unattended: true, mode: out.mode });
              } catch (e) {
                const msg = e instanceof Error ? e.message : 'failed';
                await this.db.tx.$queryRaw(Prisma.sql`
                  SELECT document_engine_schedule_mark(${schedule.id}::uuid, NULL, ${msg.slice(0, 300)}::text, ${next}::timestamptz)`);
                gos.length = 0;
              }
            });
          }, { maxWait: 10_000, timeout: 60_000 });
          for (const go of gos) go();
          started += gos.length;
        } catch (e) {
          this.log.warn(`schedule ${schedule.id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      await this.runs.finish(run, 'ok', started, null);
      return started;
    } catch (e) {
      await this.runs.finish(run, 'failed', null, e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed');
      throw e;
    }
  }

  // -------------------------------------------------------------- jobs & audit
  async listJobs(q: Record<string, unknown>): Promise<unknown> {
    const limit = Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 200);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT document_engine_jobs_json(${limit}::int) AS j`);
    return rows[0]!.j;
  }

  async listAudit(q: Record<string, unknown>): Promise<unknown> {
    const limit = Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 200);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT document_engine_audit_json(${limit}::int) AS j`);
    return rows[0]!.j;
  }

  // -------------------------------------------------------------- internals
  private async record(
    _auth: AuthContext, kind: JobKind, stage: JobStage, refKind: string, refId: string | null,
    templateId: string | null, title: string, detail: Record<string, unknown>,
  ): Promise<unknown> {
    const rows = await this.call<{ j: unknown }>(Prisma.sql`
      SELECT document_engine_job_record(${kind}::text, ${stage}::text, ${refKind}::text, ${refId}::text,
        ${templateId}::text, ${title}::text, ${JSON.stringify(detail)}::jsonb) AS j`);
    return rows[0]!.j;
  }

  /** Move the unified job linked to a legacy batch/run; a missing job is recorded, never an error. */
  private async stageForRef(auth: AuthContext, refKind: string, refId: string, stage: JobStage, detail: Record<string, unknown>): Promise<void> {
    const jobs = (await this.listJobs({ limit: 200 })) as { items: { id: string; ref_kind: string; ref_id: string; stage: JobStage; kind: JobKind }[] };
    const job = jobs.items.find((j) => j.ref_kind === refKind && j.ref_id === refId);
    if (!job) {
      await this.record(auth, refKind === 'master_import_run' ? 'master_import' : 'import', stage, refKind, refId, null, refKind, detail);
      return;
    }
    if (!canTransition(job.stage, stage)) return;
    await this.call(Prisma.sql`
      SELECT document_engine_job_stage(${job.id}::uuid, ${stage}::text, ${JSON.stringify(detail)}::jsonb, NULL)`);
  }

  /** One door call with the database problem mapping the other doors use. */
  private async call<T>(sql: Prisma.Sql): Promise<T[]> {
    await this.db.tx.$executeRaw`SAVEPOINT document_engine_call`;
    try {
      const rows = await this.db.tx.$queryRaw<T[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT document_engine_call`;
      return rows;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT document_engine_call`;
      throw p;
    }
  }
}
