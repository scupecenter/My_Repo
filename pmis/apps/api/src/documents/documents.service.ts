import { burnStamp, parseStamp, serverStamp } from '../common/photo-stamp';
import { GeoService } from './geo.service';
import { Inject, Injectable, StreamableFile } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { mintDownloadLink, verifyDownloadLink } from './download-link';
import { storageProtectionSettings } from './storage-protection';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { decodeCursor, encodeCursor, likePattern, parseLimit } from '../common/cursor';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { boolParam, oneParam, Query } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { TaskViewService, UserRefDto } from './task-view.service';
import { readExifDate } from './exif';
import { attachmentHeader, cleanOriginalName, displayName, NameParts } from './naming';
import { evalRule } from './rules';
import { formatAllowed, sniff } from './sniff';
import { StorageService, newObjectKey } from './storage.service';
import { thumbKeysOf } from '../common/thumbs';
import { suggestSlots } from './suggest';
import { photoMinCount, photosMissing } from './photo-missing.rules';

export const SITE_DOCS = 'sites.documents';
/** The largest file any document may allow (the library caps max_size_mb at 200); the multipart parser stops there. */
export const HARD_MAX_BYTES = 200 * 1024 * 1024 + 1024;

export interface DocumentFileDto {
  id: string;
  file_group_id: string;
  version: number;
  is_current: boolean;
  original_name: string;
  download_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  uploaded_by?: UserRefDto;
  uploaded_at: Date;
  approved_date: string | null;
  capture_date: Date | null;
  unknown_capture_date: boolean;
  stamp?: Record<string, unknown>;
  superseded_by: string | null;
  /** 0555: this version is the signed and the stamped copy (markers set by the person who uploaded it); absent when never marked. */
  signed?: boolean;
  stamped?: boolean;
}

export interface DocumentSlotDto {
  id: string;
  doc_type_id: string;
  doc_code: string;
  name_en: string;
  name_ar: string | null;
  kind: string;
  form_kind: string | null;
  mandatory: boolean;
  conditional: boolean;
  status: string;
  reject_reason: string | null;
  candidate_label: string | null;
  formats: string[];
  max_size_mb: number;
  min_files: number;
  max_files: number | null;
  camera_only: boolean;
  expiry_tracked: boolean;
  can_upload: boolean;
  blank_form_file_id: string | null;
  valid_to: string | null;
  /** Q226: the rule of this conditional document waits for data Workspace does not have yet (no approved Procurement order): the task cannot be approved. */
  determination_pending: boolean;
  /** Q229: the slot kept the approval of the previous version of its record (setting documents.new_version_inherit). */
  inherited_approval: boolean;
  /** Q227: the same requirement on the task or on the source record; a current file there fills this slot too. */
  shared_with: Record<string, unknown> | null;
  files: DocumentFileDto[];
  /** 0555: the document type needs a signed copy and a stamped copy (setting documents.marks); awaiting = no current version carries what it needs yet. */
  needs_signature: boolean;
  needs_stamp: boolean;
  awaiting_signed_copy: boolean;
  /** D6 (0.15.564): the minimum photos the type asks for (photo_rules.min_count) and how many are still missing; null when it asks for none. Informs only. */
  photo_min_count: number | null;
  photos_missing: number | null;
}

interface TaskCtx {
  id: string;
  site_id: string;
  region_id: number;
  state: string;
  /** Q462 (0073): accepted without documents under the historical-load waiver; its missing slots take a file after the submit or the approval. */
  historical_no_documents?: boolean;
  task_code: string;
  site_code: string;
  values: unknown;
  custom: unknown;
  site: Record<string, unknown>;
}

interface SlotRow {
  id: string;
  doc_type_id: string;
  doc_code: string;
  name_en: string;
  name_ar: string | null;
  kind: string;
  form_kind: string | null;
  status: string;
  reject_reason: string | null;
  candidate_label: string | null;
  conditional_declared: boolean;
  condition_rule: unknown;
  spec: Record<string, unknown> | null;
  dt_mandatory: boolean;
  dt_formats: string[];
  dt_max_size_mb: number;
  dt_min_files: number;
  dt_max_files: number | null;
  dt_photo_rules: unknown;
  dt_has_expiry: boolean;
  blank_form_file_id: string | null;
  valid_to: string | null;
  determination_pending: boolean;
  inherited: boolean;
}

interface FileRow {
  id: string;
  slot_id: string;
  file_group_id: string;
  version: number;
  is_current: boolean;
  original_name: string;
  stored_name: string;
  ext: string | null;
  mime_type: string;
  size_bytes: bigint;
  sha256: string;
  uploaded_by: string;
  uploaded_at: Date;
  approved_date: string | null;
  capture_date: Date | null;
  unknown_capture_date: boolean;
  stamp_meta: Record<string, unknown> | null;
  superseded_by: string | null;
  withdrawn_at: Date | null;
  ord?: number;
}

const ORD = Prisma.sql`(SELECT count(DISTINCT x.file_group_id) FROM document_files x WHERE x.slot_id = f.slot_id
  AND (SELECT min(y.uploaded_at) FROM document_files y WHERE y.file_group_id = x.file_group_id) <= (SELECT min(y.uploaded_at) FROM document_files y WHERE y.file_group_id = f.file_group_id))::int`;
const strArr = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** Splits the conditional documents into those whose rule holds and those whose rule does not (a rule that cannot be judged is in neither). */
function judge(defs: { id: string; condition_rule: unknown }[], ctx: Record<string, unknown>): { yes: string[]; no: string[] } {
  const yes: string[] = [];
  const no: string[] = [];
  for (const d of defs) {
    const r = evalRule(d.condition_rule, ctx);
    if (r === true) yes.push(d.id);
    else if (r === false) no.push(d.id);
  }
  return { yes, no };
}

/** Who owns a set of slots: a task, or a register record (keyed on its logical record). */
export interface SlotOwner {
  kind: 'task' | 'record' | 'daily_plan' | 'status_update';
  /** task id, or the logical record (entity_id) of a register record */
  key: string;
  site_code: string;
  /** the middle part of the file name: the task code, or the register key */
  name_code: string | null;
  can_upload: boolean;
  /** why nothing can be uploaded now, for the 409 */
  closed_detail: string | null;
}

/** A register record version as the documents read it. */
export interface RecordCtx {
  id: string;
  entity_id: string;
  register_key: string;
  record_type: string | null;
  module_key: string;
  site_id: string | null;
  region_id: number | null;
  state: string;
  task_id: string | null;
  site_code: string | null;
  data: Record<string, unknown>;
  custom: Record<string, unknown>;
  site: Record<string, unknown> | null;
}

const photoBody = z.object({
  region_id: z.coerce.number().int().positive().optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  update_id: z.string().uuid().optional(), site_id: z.string().uuid(),
}).passthrough();
const addSlotBody = z.object({ doc_code: z.string().min(1).max(40), candidate_label: z.string().trim().max(100).nullable().optional() }).strict();
const suggestBody = z.object({ file_names: z.array(z.string().max(255)).min(1).max(50) }).strict();

@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly view: TaskViewService,
    private readonly storage: StorageService,
    private readonly geo: GeoService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ----------------------------------------------------------------------------------------------------------------- task context

  /** The task as the caller may see it (404 outside the caller's regions), with the site row the rules read. */
  async taskCtx(taskId: string): Promise<TaskCtx> {
    const regions = await this.access.requireRegions('sites', 'view');
    if (!uuidSchema.safeParse(taskId).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ id: string; site_id: string; region_id: number; state: string; historical_no_documents: boolean; task_code: string; site_code: string; values: unknown; custom: unknown; site: Record<string, unknown> }[]>(Prisma.sql`
      SELECT t.id::text AS id, t.site_id::text AS site_id, t.region_id, t.state::text AS state, t.historical_no_documents, td.code AS task_code, s.site_code, t."values" AS "values", t.custom AS custom, to_jsonb(s) AS site
      FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id JOIN sites s ON s.id = t.site_id
      WHERE t.id = ${taskId}::uuid ${regions === null ? Prisma.empty : Prisma.sql`AND t.region_id = ANY(${regions}::int[])`}`);
    const r = rows[0];
    if (!r) throw problems.notFound('The task does not exist or is not visible to you.');
    return r;
  }

  /**
   * Builds and refreshes the slot set of a task: the database adds the slots of unconditional documents when the task opens (trigger) and here the API
   * judges the conditional ones with the rule language (a rule it cannot judge changes nothing).
   */
  async syncSlots(task: TaskCtx): Promise<void> {
    if (['approved', 'na', 'skipped'].includes(task.state)) return;
    const defs = await this.db.tx.$queryRaw<{ id: string; condition_rule: unknown }[]>(Prisma.sql`
      SELECT dt.id::text AS id, dt.condition_rule FROM document_types dt
      WHERE dt.lib_managed AND dt.is_active AND dt.published_version > 0 AND dt.condition_rule IS NOT NULL
        AND EXISTS (SELECT 1 FROM document_type_placements pl JOIN task_definitions pd ON pd.id = pl.task_def_id WHERE pl.doc_type_id = dt.id AND pl.kind = 'task' AND pd.code = ${task.task_code})`);
    if (defs.length === 0) return;
    const ctx = await this.ruleCtx(task.site_id, task.task_code, task.site, { values: task.values ?? {}, custom: task.custom ?? {} });
    const { yes, no } = judge(defs, ctx);
    // Q226: a rule that reads the Procurement delivery while it is still undecided waits as "pending determination" (blocks the approval)
    const pending = ctx.procurement_pending === true
      ? defs.filter((d) => !yes.includes(d.id) && !no.includes(d.id) && JSON.stringify(d.condition_rule).includes('procurement.')).map((d) => d.id)
      : [];
    if (task.state === 'open' || task.state === 'entry') await this.db.tx.$queryRaw(Prisma.sql`SELECT doc_sync_task_slots(${task.id}::uuid, ${yes}::uuid[], ${no}::uuid[])`);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT doc_mark_pending(${task.id}::uuid, ${pending}::uuid[])`);
  }

  /**
   * What the rule language reads (ADR 0009 section 7): the site row (with its custom fields, such as near_airport, Q130), the task or record values, the
   * delivery scenario and the site's Procurement delivery (B1, Q130: `procurement.delivery`, from the Procurement records whose scope is a source scope
   * of the task).
   */
  private async ruleCtx(siteId: string, taskCode: string | null, site: Record<string, unknown>, task: Record<string, unknown>): Promise<Record<string, unknown>> {
    const p = await this.db.tx.$queryRaw<{ d: string | null }[]>(Prisma.sql`SELECT doc_procurement_delivery(${siteId}::uuid, ${taskCode ?? ''}::text) AS d`);
    const delivery = p[0]?.d ?? null;
    // Q226: `pending` = no approved order decides yet (none, one without a delivery, or mixed): the rule cannot be judged
    const pending = delivery === 'pending';
    return {
      site: { ...site, scenario: site.delivery_scenario },
      task,
      scenario: site.delivery_scenario,
      procurement: delivery === null || pending ? {} : { delivery },
      procurement_pending: pending,
    };
  }

  /** Pending or ongoing; or, Q462 (0073), submitted or approved without its documents under the historical-load waiver (the database lets only a missing slot take a file). */
  private takesFiles(task: TaskCtx): boolean {
    return task.state === 'open' || task.state === 'entry' || (task.historical_no_documents === true && ['in_review', 'in_approval', 'approved'].includes(task.state));
  }

  private async canUpload(auth: AuthContext, task: TaskCtx): Promise<boolean> {
    if (!this.takesFiles(task)) return false;
    if (!(await this.access.hasGrant(auth, 'sites', 'edit'))) return false;
    const regions = await this.access.regions('sites', 'edit');
    if (regions !== null && !regions.includes(task.region_id)) return false;
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
      SELECT (wf_is_eligible(${task.id}::uuid, 'entry', ${auth.user.id}::uuid) OR (app_actor_is_system_admin() AND NOT wf_has_holder(${task.id}::uuid, 'entry'))) AS ok`);
    return r[0]?.ok === true;
  }

  // ----------------------------------------------------------------------------------------------------------------- slots

  async slotsOf(auth: AuthContext, taskId: string): Promise<DocumentSlotDto[]> {
    const task = await this.taskCtx(taskId);
    return this.buildSlots(auth, task);
  }

  /** Same as slotsOf for a task row the caller has already been allowed to see. */
  async slotsForVisibleTask(auth: AuthContext, taskId: string): Promise<DocumentSlotDto[]> {
    const rows = await this.db.tx.$queryRaw<{ id: string; site_id: string; region_id: number; state: string; historical_no_documents: boolean; task_code: string; site_code: string; values: unknown; custom: unknown; site: Record<string, unknown> }[]>(Prisma.sql`
      SELECT t.id::text AS id, t.site_id::text AS site_id, t.region_id, t.state::text AS state, t.historical_no_documents, td.code AS task_code, s.site_code, t."values" AS "values", t.custom AS custom, to_jsonb(s) AS site
      FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id JOIN sites s ON s.id = t.site_id WHERE t.id = ${taskId}::uuid`);
    const r = rows[0];
    return r ? this.buildSlots(auth, r) : [];
  }

  /** Judges the conditional documents of a task before it is submitted (the engine reads the slots). A task the caller cannot see is ignored. */
  async syncTaskById(taskId: string): Promise<void> {
    const rows = await this.db.tx.$queryRaw<TaskCtx[]>(Prisma.sql`
      SELECT t.id::text AS id, t.site_id::text AS site_id, t.region_id, t.state::text AS state, t.historical_no_documents, td.code AS task_code, s.site_code, t."values" AS "values", t.custom AS custom, to_jsonb(s) AS site
      FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id JOIN sites s ON s.id = t.site_id WHERE t.id = ${taskId}::uuid`);
    if (rows[0]) await this.syncSlots(rows[0]);
  }

  private async buildSlots(auth: AuthContext, task: TaskCtx): Promise<DocumentSlotDto[]> {
    await this.syncSlots(task);
    const can = await this.canUpload(auth, task);
    return this.slotDtos({ kind: 'task', key: task.id, site_code: task.site_code, name_code: task.task_code, can_upload: can, closed_detail: null });
  }

  /** The slots of a task or of a register record (keyed on its logical record), as the screens show them. */
  async slotDtos(owner: SlotOwner): Promise<DocumentSlotDto[]> {
    return this.withMarks(await this.slotDtosBase(owner));
  }

  /** 0555: the signed and stamped markers of the versions and what each slot's type needs. Never blocks anything: it only informs. */
  private async withMarks(slots: Omit<DocumentSlotDto, 'needs_signature' | 'needs_stamp' | 'awaiting_signed_copy'>[]): Promise<DocumentSlotDto[]> {
    if (slots.length === 0) return [];
    const ids = slots.flatMap((s) => s.files.map((f) => f.id));
    const cfg = (await this.db.tx.$queryRaw<{ j: { types: Record<string, { signature?: boolean; stamp?: boolean }> } }[]>(Prisma.sql`SELECT doc_marks_cfg() AS j`))[0]?.j.types ?? {};
    const marks = ids.length ? ((await this.db.tx.$queryRaw<{ j: Record<string, { signed: boolean; stamped: boolean }> }[]>(Prisma.sql`SELECT doc_file_marks(${ids}::uuid[]) AS j`))[0]?.j ?? {}) : {};
    return slots.map((s) => {
      const need = cfg[s.doc_code] ?? {};
      const needs_signature = need.signature === true, needs_stamp = need.stamp === true;
      const files = s.files.map((f) => (marks[f.id] ? { ...f, signed: marks[f.id]!.signed, stamped: marks[f.id]!.stamped } : f));
      const ok = (f: DocumentFileDto) => f.is_current && !f.superseded_by && (!needs_signature || f.signed === true) && (!needs_stamp || f.stamped === true);
      return { ...s, files, needs_signature, needs_stamp, awaiting_signed_copy: (needs_signature || needs_stamp) && !files.some(ok) };
    });
  }

  private async slotDtosBase(owner: SlotOwner): Promise<Omit<DocumentSlotDto, 'needs_signature' | 'needs_stamp' | 'awaiting_signed_copy'>[]> {
    const where =
      owner.kind === 'task' ? Prisma.sql`ds.task_id = ${owner.key}::uuid`
      : owner.kind === 'daily_plan' ? Prisma.sql`ds.daily_plan_row_id IN (SELECT doc_dp_photo_row_ids(${owner.key}::uuid))`
      : owner.kind === 'status_update' ? Prisma.sql`ds.status_update_id = ${owner.key}::uuid`
      : Prisma.sql`ds.register_entity_id = ${owner.key}::uuid`;
    const slots = await this.db.tx.$queryRaw<SlotRow[]>(Prisma.sql`
      SELECT ds.id::text AS id, ds.doc_type_id::text AS doc_type_id, dt.code AS doc_code, dt.name_en, dt.name_ar, dt.kind::text AS kind, dt.form_kind, ds.status::text AS status, ds.reject_reason,
        ds.candidate_label, ds.conditional_declared, dt.condition_rule, v.spec, dt.is_mandatory AS dt_mandatory, dt.formats AS dt_formats, dt.max_size_mb AS dt_max_size_mb,
        dt.min_files AS dt_min_files, dt.max_files AS dt_max_files, dt.photo_rules AS dt_photo_rules, dt.has_expiry AS dt_has_expiry,
        dt.blank_form_file_id::text AS blank_form_file_id, ds.valid_to::text AS valid_to, ds.determination_pending, (ds.inherited_at IS NOT NULL) AS inherited
      FROM document_slots ds JOIN document_types dt ON dt.id = ds.doc_type_id LEFT JOIN document_type_versions v ON v.id = ds.doc_type_version_id
      WHERE ${where} ORDER BY dt.code, ds.candidate_label NULLS FIRST, ds.id`);
    if (slots.length === 0) return [];
    const files = await this.fileRows(slots.map((s) => s.id));
    const refs = await this.view.userRefs([...new Set(files.map((f) => f.uploaded_by))]);
    const can = owner.can_upload;
    const twins = new Map((await this.db.tx.$queryRaw<{ slot_id: string; twin: Record<string, unknown> | null }[]>(Prisma.sql`
      SELECT slot_id::text AS slot_id, twin FROM doc_slot_twins(${slots.map((x) => x.id)}::uuid[])`)).map((t) => [t.slot_id, t.twin]));
    return slots.map((s) => {
      const spec = s.spec ?? {};
      const photo = (spec.photo_rules ?? s.dt_photo_rules) as { camera_only?: unknown } | null;
      const slotFiles = files.filter((f) => f.slot_id === s.id);
      return {
        id: s.id,
        doc_type_id: s.doc_type_id,
        doc_code: s.doc_code,
        name_en: s.name_en,
        name_ar: s.name_ar,
        kind: s.form_kind ? 'generated_form' : s.kind,
        form_kind: s.form_kind,
        mandatory: typeof spec.mandatory === 'boolean' ? spec.mandatory : s.dt_mandatory,
        conditional: s.condition_rule !== null && s.condition_rule !== undefined,
        status: s.status,
        reject_reason: s.reject_reason,
        candidate_label: s.candidate_label,
        formats: strArr(spec.formats) ?? s.dt_formats,
        max_size_mb: num(spec.max_size_mb) ?? s.dt_max_size_mb,
        min_files: num(spec.min_files) ?? s.dt_min_files,
        max_files: spec.max_files === undefined ? s.dt_max_files : (spec.max_files as number | null),
        camera_only: typeof photo === 'object' && photo !== null && photo.camera_only === true,
        photo_min_count: photoMinCount(photo),
        photos_missing: photosMissing(photo, slotFiles),
        expiry_tracked: typeof spec.expiry_tracked === 'boolean' ? spec.expiry_tracked : s.dt_has_expiry,
        can_upload: can && (['missing', 'uploaded', 'rejected'].includes(s.status) || (s.status === 'approved' && s.inherited)),
        blank_form_file_id: s.blank_form_file_id,
        valid_to: s.valid_to,
        determination_pending: s.determination_pending,
        inherited_approval: s.inherited,
        shared_with: twins.get(s.id) ?? null,
        files: slotFiles.map((f) => this.fileDto(f, refs, { site_code: owner.site_code, task_code: owner.name_code, doc_code: s.doc_code, candidate_label: s.candidate_label, ordinal: f.ord })),
      };
    });
  }

  private async fileRows(slotIds: string[]): Promise<FileRow[]> {
    return this.db.tx.$queryRaw<FileRow[]>(Prisma.sql`
      SELECT * FROM (
        SELECT f.id::text AS id, f.slot_id::text AS slot_id, f.file_group_id::text AS file_group_id, f.version, f.is_current, f.original_name, f.stored_name, f.ext, f.mime_type,
          f.size_bytes, f.sha256, f.uploaded_by::text AS uploaded_by, f.uploaded_at, f.approved_date::text AS approved_date, f.capture_date, f.unknown_capture_date, f.stamp_meta,
          f.superseded_by::text AS superseded_by, f.withdrawn_at,
          ${ORD} AS ord
        FROM document_files f WHERE f.slot_id = ANY(${slotIds}::uuid[])) x ORDER BY x.uploaded_at, x.id`);
  }

  private fileDto(f: FileRow, refs: Map<string, UserRefDto>, n: Omit<NameParts, 'approved_date' | 'uploaded_at' | 'ext' | 'version' | 'is_current'>): DocumentFileDto {
    const u = refs.get(f.uploaded_by);
    const dto: DocumentFileDto = {
      id: f.id,
      file_group_id: f.file_group_id,
      version: f.version,
      is_current: f.is_current,
      original_name: f.original_name,
      download_name: displayName({ ...n, approved_date: f.approved_date, uploaded_at: f.uploaded_at, ext: f.ext ?? 'bin', version: f.version, is_current: f.is_current }),
      mime_type: f.mime_type,
      size_bytes: Number(f.size_bytes),
      sha256: f.sha256,
      uploaded_at: f.uploaded_at,
      approved_date: f.approved_date,
      capture_date: f.capture_date,
      unknown_capture_date: f.unknown_capture_date,
      superseded_by: f.superseded_by,
    };
    if (f.stamp_meta) dto.stamp = f.stamp_meta;
    if (u) dto.uploaded_by = u;
    return dto;
  }

  private async slotOf(auth: AuthContext, taskId: string, slotId: string): Promise<{ task: TaskCtx; slot: DocumentSlotDto }> {
    const task = await this.taskCtx(taskId);
    if (!uuidSchema.safeParse(slotId).success) throw problems.notFound();
    const slot = (await this.buildSlots(auth, task)).find((s) => s.id === slotId);
    if (!slot) throw problems.notFound('The slot does not exist on this task.');
    return { task, slot };
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT doc_call`;
    try {
      const r = await fn();
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT doc_call`;
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT doc_call`;
      throw p;
    }
  }

  // ----------------------------------------------------------------------------------------------------------------- add, withdraw, suggest

  async addSlot(auth: AuthContext, taskId: string, raw: unknown): Promise<DocumentSlotDto> {
    const task = await this.taskCtx(taskId);
    const b = parse(addSlotBody, raw);
    const sid = await this.call(async () => {
      const r = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT doc_add_slot(${task.id}::uuid, ${b.doc_code}::text, ${b.candidate_label ?? null}::text)::text AS id`);
      return (r[0] as { id: string }).id;
    });
    const slot = (await this.buildSlots(auth, task)).find((s) => s.id === sid);
    if (!slot) throw problems.notFound();
    return slot;
  }

  async withdraw(auth: AuthContext, taskId: string, slotId: string, fileId: string): Promise<DocumentSlotDto> {
    const { task } = await this.slotOf(auth, taskId, slotId);
    if (!uuidSchema.safeParse(fileId).success) throw problems.notFound();
    await this.call(() => this.db.tx.$queryRaw(Prisma.sql`SELECT doc_withdraw_file(${slotId}::uuid, ${fileId}::uuid)`));
    await this.dropThumbs(fileId);
    const slot = (await this.buildSlots(auth, task)).find((s) => s.id === slotId);
    if (!slot) throw problems.notFound();
    return slot;
  }

  /** A withdrawn file keeps its row and its original; its generated thumbnails (derived data) are removed. A failure here never fails the withdrawal. */
  private async dropThumbs(fileId: string): Promise<void> {
    try {
      const r = await this.db.tx.$queryRaw<{ storage_key: string; cfg: { thumbnails?: { small_px: number; medium_px: number } } }[]>(
        Prisma.sql`SELECT f.storage_key, media_gallery_state() AS cfg FROM document_files f WHERE f.id = ${fileId}::uuid`);
      const th = r[0]?.cfg?.thumbnails;
      if (!r[0] || !th) return;
      for (const k of thumbKeysOf(r[0].storage_key, th)) await this.storage.store.remove(k).catch(() => undefined);
    } catch {
      /* derived data: it is made again on request */
    }
  }

  async suggest(auth: AuthContext, taskId: string, raw: unknown): Promise<{ items: { file_name: string; suggestions: { slot_id: string; doc_code: string; score: number }[] }[] }> {
    const task = await this.taskCtx(taskId);
    const b = parse(suggestBody, raw);
    const slots = (await this.buildSlots(auth, task)).filter((s) => s.status !== 'not_required');
    return { items: b.file_names.map((file_name) => ({ file_name, suggestions: suggestSlots(file_name, slots.map((s) => ({ slot_id: s.id, doc_code: s.doc_code, name_en: s.name_en, name_ar: s.name_ar, candidate_label: s.candidate_label }))) })) };
  }

  // ----------------------------------------------------------------------------------------------------------------- slots of register records (Q131)

  /** The record version as the caller may see it: the register must be enabled, its module usable (403) and the row in the caller's regions (404). */
  async recordCtx(key: string, recordId: string): Promise<RecordCtx> {
    const defs = await this.db.tx.$queryRaw<{ module_key: string }[]>(Prisma.sql`SELECT module_key FROM register_definitions WHERE register_key = ${key} AND is_active AND enabled`);
    const def = defs[0];
    if (!def) throw problems.notFound('This register does not exist.');
    const regions = await this.access.requireRegions(def.module_key, 'view');
    // Attachments pass the record's own project door (12312), not the Documents grant
    // alone: a record of an excluded project is absent here exactly as in Registers.
    const projs = await this.access.projects(def.module_key, 'view');
    if (!uuidSchema.safeParse(recordId).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<RecordCtx[]>(Prisma.sql`
      SELECT r.id::text AS id, r.entity_id::text AS entity_id, r.register_key, r.record_type, ${def.module_key}::text AS module_key, r.site_id::text AS site_id, r.region_id,
        r.state, r.task_id::text AS task_id, s.site_code, r.data, r.custom, CASE WHEN s.id IS NULL THEN NULL ELSE to_jsonb(s) END AS site
      FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
      WHERE r.id = ${recordId}::uuid AND r.register_key = ${key}
        ${regions === null ? Prisma.empty : Prisma.sql`AND (r.is_global OR r.region_id = ANY(${regions}::int[]))`}
        ${projs === null ? Prisma.empty : Prisma.sql`AND (r.site_id IS NULL OR s.project_id IS NULL OR s.project_id = ANY(${projs}::uuid[]))`}`);
    const r = rows[0];
    if (!r) throw problems.notFound('The record does not exist or is not visible to you.');
    return r;
  }

  /** Judges the conditional documents placed on the record's register (rule roots site, record, procurement) and refreshes its slot set. */
  async syncRecord(r: RecordCtx): Promise<void> {
    if (r.state !== 'entry') return;
    const defs = await this.db.tx.$queryRaw<{ id: string; condition_rule: unknown }[]>(Prisma.sql`
      SELECT dt.id::text AS id, dt.condition_rule FROM document_types dt
      WHERE dt.lib_managed AND dt.is_active AND dt.published_version > 0 AND dt.condition_rule IS NOT NULL
        AND EXISTS (SELECT 1 FROM document_type_placements pl WHERE pl.doc_type_id = dt.id AND pl.kind = 'register' AND pl.register_key = ${r.register_key}
                      AND (pl.record_type IS NULL OR pl.record_type = ${r.record_type}))`);
    let yes: string[] = [];
    let no: string[] = [];
    if (defs.length > 0) {
      const ctx: Record<string, unknown> = r.site_id && r.site ? await this.ruleCtx(r.site_id, null, r.site, {}) : { site: {}, task: {}, procurement: {} };
      ctx.record = { data: r.data ?? {}, custom: r.custom ?? {}, record_type: r.record_type };
      ({ yes, no } = judge(defs, ctx));
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT doc_sync_record_slots(${r.id}::uuid, ${yes}::uuid[], ${no}::uuid[])`);
  }

  /** Before a register record is submitted: the conditional documents that apply now become slots, so the database gate counts them. */
  async syncRecordById(recordId: string): Promise<void> {
    const rows = await this.db.tx.$queryRaw<RecordCtx[]>(Prisma.sql`
      SELECT r.id::text AS id, r.entity_id::text AS entity_id, r.register_key, r.record_type, ''::text AS module_key, r.site_id::text AS site_id, r.region_id,
        r.state, r.task_id::text AS task_id, s.site_code, r.data, r.custom, CASE WHEN s.id IS NULL THEN NULL ELSE to_jsonb(s) END AS site
      FROM register_records r LEFT JOIN sites s ON s.id = r.site_id WHERE r.id = ${recordId}::uuid`);
    if (rows[0]) await this.syncRecord(rows[0]);
  }

  private async recordOwner(auth: AuthContext, r: RecordCtx): Promise<SlotOwner> {
    let can = false;
    if (r.state === 'entry' && (await this.access.hasGrant(auth, r.module_key, 'edit'))) {
      const regions = await this.access.regions(r.module_key, 'edit');
      // Uploading is a write: the (module, edit) project scope must cover the record's
      // project too (12312); a site with no project is global, as in Registers.
      const projs = await this.access.projects(r.module_key, 'edit');
      const projectId = typeof r.site?.project_id === 'string' ? r.site.project_id : null;
      const projectOk = projs === null || projectId === null || projs.includes(projectId);
      // Q228: a global record (no site, no region) is edited by a holder of the module's edit right in any region
      if (projectOk && (regions === null || (r.region_id === null ? regions.length > 0 : regions.includes(r.region_id)))) {
        const q = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
          SELECT ((reg_is_eligible(x.id, 'entry', ${auth.user.id}::uuid) OR (app_actor_is_system_admin() AND NOT reg_has_holder(x.id, 'entry')))
                  AND (x.ball_in_court_user_id IS NULL OR x.ball_in_court_user_id = ${auth.user.id}::uuid OR NOT reg_is_eligible(x.id, 'entry', x.ball_in_court_user_id))) AS ok
          FROM register_records x WHERE x.id = ${r.id}::uuid`);
        can = q[0]?.ok === true;
      }
    }
    const closed = r.state === 'entry' ? null : 'Documents can be uploaded only while a version of the record is in Data Entry (start a new version of an approved record).';
    return { kind: 'record', key: r.entity_id, site_code: r.site_code ?? 'GLOBAL', name_code: r.register_key.toUpperCase(), can_upload: can, closed_detail: closed };
  }

  private async recordSlotsFor(auth: AuthContext, r: RecordCtx): Promise<DocumentSlotDto[]> {
    await this.syncRecord(r);
    return this.slotDtos(await this.recordOwner(auth, r));
  }

  /** GET .../records/{id}/slots: the record's own slots (keyed on the logical record), the task it is the source of, and what Submit still needs. */
  async recordSlots(auth: AuthContext, key: string, recordId: string): Promise<{ items: DocumentSlotDto[]; task_id: string | null; missing_for_submit: string[] }> {
    const r = await this.recordCtx(key, recordId);
    const items = await this.recordSlotsFor(auth, r);
    const miss = await this.db.tx.$queryRaw<{ m: string[] }[]>(Prisma.sql`SELECT doc_record_missing(${r.id}::uuid) AS m`);
    return { items, task_id: r.task_id, missing_for_submit: r.state === 'entry' ? (miss[0]?.m ?? []) : [] };
  }

  private async recordSlotOf(auth: AuthContext, key: string, recordId: string, slotId: string): Promise<{ r: RecordCtx; slot: DocumentSlotDto }> {
    const r = await this.recordCtx(key, recordId);
    if (!uuidSchema.safeParse(slotId).success) throw problems.notFound();
    const slot = (await this.recordSlotsFor(auth, r)).find((s) => s.id === slotId);
    if (!slot) throw problems.notFound('The slot does not exist on this record.');
    return { r, slot };
  }

  async addRecordSlot(auth: AuthContext, key: string, recordId: string, raw: unknown): Promise<DocumentSlotDto> {
    const r = await this.recordCtx(key, recordId);
    const b = parse(addSlotBody, raw);
    const sid = await this.call(async () => {
      const x = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT doc_add_record_slot(${r.id}::uuid, ${b.doc_code}::text, ${b.candidate_label ?? null}::text)::text AS id`);
      return (x[0] as { id: string }).id;
    });
    const slot = (await this.recordSlotsFor(auth, r)).find((s) => s.id === sid);
    if (!slot) throw problems.notFound();
    return slot;
  }

  async uploadRecord(
    auth: AuthContext, key: string, recordId: string, slotId: string, file: { buffer: Buffer; originalname: string } | undefined, body: Record<string, unknown> | undefined,
  ): Promise<DocumentFileDto> {
    const { r, slot } = await this.recordSlotOf(auth, key, recordId, slotId);
    const owner = await this.recordOwner(auth, r);
    return this.uploadInto({ ...owner, can_upload: slot.can_upload }, slot, file, body, () => this.recordSlotsFor(auth, r));
  }

  async withdrawRecord(auth: AuthContext, key: string, recordId: string, slotId: string, fileId: string): Promise<DocumentSlotDto> {
    const { r } = await this.recordSlotOf(auth, key, recordId, slotId);
    if (!uuidSchema.safeParse(fileId).success) throw problems.notFound();
    await this.call(() => this.db.tx.$queryRaw(Prisma.sql`SELECT doc_withdraw_file(${slotId}::uuid, ${fileId}::uuid)`));
    await this.dropThumbs(fileId);
    const slot = (await this.recordSlotsFor(auth, r)).find((s) => s.id === slotId);
    if (!slot) throw problems.notFound();
    return slot;
  }


  // ----------------------------------------------------------------------------------------------------------------- photo fields (0473)

  /** A photo slot's site and the owner the screens use: the plan of a Daily Plan row, or the status update. */
  private async photoOwnerOf(kind: 'daily_plan' | 'status_update', slotId: string): Promise<{ owner: SlotOwner; site_id: string }> {
    if (!uuidSchema.safeParse(slotId).success) throw problems.notFound();
    // daily_plans/daily_plan_rows carry no app-role grant (app_grants.sql: doors only), so the plan of a Daily Plan
    // photo slot is read through the definer door doc_dp_photo_owner (12313), never by joining those tables here.
    const q = await this.db.tx.$queryRaw<{ key: string | null; site_id: string; site_code: string; region_id: number; plan_date: string | null }[]>(Prisma.sql`
      SELECT ${kind === 'daily_plan' ? Prisma.sql`(doc_dp_photo_owner(ds.id) ->> 'plan_id')` : Prisma.sql`ds.status_update_id::text`} AS key,
        ds.site_id::text AS site_id, s.site_code, ds.region_id,
        ${kind === 'daily_plan' ? Prisma.sql`(doc_dp_photo_owner(ds.id) ->> 'plan_date')` : Prisma.sql`NULL::text`} AS plan_date
      FROM document_slots ds JOIN sites s ON s.id = ds.site_id
      WHERE ds.id = ${slotId}::uuid AND ${kind === 'daily_plan' ? Prisma.sql`ds.daily_plan_row_id IS NOT NULL` : Prisma.sql`ds.status_update_id IS NOT NULL`}`);
    const x = q[0];
    if (!x || !x.key) throw problems.notFound();
    const can = kind === 'daily_plan'
      ? (await this.db.tx.$queryRaw<{ c: boolean }[]>(Prisma.sql`SELECT doc_dp_photo_can(${x.region_id}::int, ${x.plan_date}::date) AS c`))[0]?.c === true
      : (await this.db.tx.$queryRaw<{ c: boolean }[]>(Prisma.sql`SELECT doc_su_photo_can(${x.key}::uuid) AS c`))[0]?.c === true;
    return { owner: { kind, key: x.key, site_code: x.site_code, name_code: kind === 'daily_plan' ? 'DAILYPLAN' : 'STATUS', can_upload: can, closed_detail: can ? null : 'The photos of this screen can no longer be changed by you (locked day, ended week, or not your update).' }, site_id: x.site_id };
  }

  /** GET /photo-slots/daily-plan?region_id=&date=: the photos of the day's plan, per site, plus whether the field is on and may be changed. */
  async dailyPlanPhotos(region: unknown, date: unknown): Promise<{ enabled: boolean; can_upload: boolean; items: (DocumentSlotDto & { site_id: string })[] }> {
    const p = parse(z.object({ region_id: z.coerce.number().int().positive(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(), { region_id: region, date });
    const on = await this.photoFieldOn('PHOTO_DAILY_PLAN');
    const can = (await this.db.tx.$queryRaw<{ c: boolean }[]>(Prisma.sql`SELECT doc_dp_photo_can(${p.region_id}::int, ${p.date}::date) AS c`))[0]?.c === true;
    const plan = await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`SELECT doc_dp_photo_plan(${p.region_id}::int, ${p.date}::date)::text AS id`);
    if (!plan[0]?.id) return { enabled: on, can_upload: can && on, items: [] };
    const slots = await this.slotDtos({ kind: 'daily_plan', key: plan[0].id, site_code: 'X', name_code: null, can_upload: can && on, closed_detail: null });
    return { enabled: on, can_upload: can && on, items: await this.withSite(slots) };
  }

  /** GET /photo-slots/status-update?update_id=: the photos of one status update, per site. */
  async statusUpdatePhotos(updateId: unknown): Promise<{ enabled: boolean; can_upload: boolean; items: (DocumentSlotDto & { site_id: string })[] }> {
    const p = parse(z.object({ update_id: z.string().uuid() }).strict(), { update_id: updateId });
    const on = await this.photoFieldOn('PHOTO_STATUS_UPDATE');
    const can = (await this.db.tx.$queryRaw<{ c: boolean }[]>(Prisma.sql`SELECT doc_su_photo_can(${p.update_id}::uuid) AS c`))[0]?.c === true;
    const slots = await this.slotDtos({ kind: 'status_update', key: p.update_id, site_code: 'X', name_code: null, can_upload: can && on, closed_detail: null });
    return { enabled: on, can_upload: can && on, items: await this.withSite(slots) };
  }

  private async photoFieldOn(code: string): Promise<boolean> {
    const r = await this.db.tx.$queryRaw<{ on: boolean }[]>(Prisma.sql`SELECT (is_active AND published_version > 0) AS "on" FROM document_types WHERE code = ${code}`);
    return r[0]?.on === true;
  }

  private async withSite(slots: DocumentSlotDto[]): Promise<(DocumentSlotDto & { site_id: string })[]> {
    if (slots.length === 0) return [];
    const m = new Map((await this.db.tx.$queryRaw<{ id: string; site_id: string }[]>(Prisma.sql`SELECT id::text AS id, site_id::text AS site_id FROM document_slots WHERE id = ANY (${slots.map((x) => x.id)}::uuid[])`)).map((x) => [x.id, x.site_id]));
    return slots.map((x) => ({ ...x, site_id: m.get(x.id) ?? '' }));
  }

  /** POST /photo-slots/daily-plan/files (multipart: region_id, date, site_id, file): makes the row and the slot on first use, then the same upload checks. */
  async uploadDailyPlanPhoto(file: { buffer: Buffer; originalname: string } | undefined, body: Record<string, unknown> | undefined): Promise<DocumentFileDto> {
    const b = parse(photoBody, body ?? {});
    if (b.region_id === undefined || b.date === undefined) throw problems.validation([{ path: '/region_id', code: 'required', message: 'region_id and date are needed.' }]);
    const sid = await this.call(async () => (await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT doc_dp_photo_slot(${b.region_id}::int, ${b.date}::date, ${b.site_id}::uuid, 'PHOTO_DAILY_PLAN')::text AS id`))[0]!.id);
    return this.uploadPhoto('daily_plan', sid, file, body);
  }

  /** POST /photo-slots/status-update/files (multipart: update_id, site_id, file). */
  async uploadStatusUpdatePhoto(file: { buffer: Buffer; originalname: string } | undefined, body: Record<string, unknown> | undefined): Promise<DocumentFileDto> {
    const b = parse(photoBody, body ?? {});
    if (b.update_id === undefined) throw problems.validation([{ path: '/update_id', code: 'required', message: 'update_id is needed.' }]);
    const sid = await this.call(async () => (await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT doc_su_photo_slot(${b.update_id}::uuid, ${b.site_id}::uuid, 'PHOTO_STATUS_UPDATE')::text AS id`))[0]!.id);
    return this.uploadPhoto('status_update', sid, file, body);
  }

  private async uploadPhoto(kind: 'daily_plan' | 'status_update', slotId: string, file: { buffer: Buffer; originalname: string } | undefined, body: Record<string, unknown> | undefined): Promise<DocumentFileDto> {
    const { owner } = await this.photoOwnerOf(kind, slotId);
    const reload = () => this.slotDtos(owner);
    const slot = (await reload()).find((x) => x.id === slotId);
    if (!slot) throw problems.notFound();
    return this.uploadInto(owner, slot, file, body, reload);
  }

  /** DELETE /photo-slots/{kind}/{slotId}/files/{fileId}: withdraws a version (hidden, never deleted); the database applies the owner's write rules. */
  async withdrawPhoto(kind: 'daily_plan' | 'status_update', slotId: string, fileId: string): Promise<DocumentSlotDto> {
    const { owner } = await this.photoOwnerOf(kind, slotId);
    if (!uuidSchema.safeParse(fileId).success) throw problems.notFound();
    await this.call(() => this.db.tx.$queryRaw(Prisma.sql`SELECT doc_withdraw_file(${slotId}::uuid, ${fileId}::uuid)`));
    await this.dropThumbs(fileId);
    const slot = (await this.slotDtos(owner)).find((x) => x.id === slotId);
    if (!slot) throw problems.notFound();
    return slot;
  }

  // ----------------------------------------------------------------------------------------------------------------- upload

  async upload(
    auth: AuthContext, taskId: string, slotId: string, file: { buffer: Buffer; originalname: string } | undefined, body: Record<string, unknown> | undefined,
  ): Promise<DocumentFileDto> {
    const { task, slot } = await this.slotOf(auth, taskId, slotId);
    const closed = !this.takesFiles(task) ? `Documents can be uploaded only while the task is pending or ongoing (it is ${task.state}).` : null;
    const owner: SlotOwner = { kind: 'task', key: task.id, site_code: task.site_code, name_code: task.task_code, can_upload: slot.can_upload, closed_detail: closed };
    return this.uploadInto(owner, slot, file, body, () => this.buildSlots(auth, task));
  }

  /** The upload checks and the store, for a slot of a task or of a register record (same rules, ADR 0008). */
  async uploadInto(
    owner: SlotOwner, slot: DocumentSlotDto, file: { buffer: Buffer; originalname: string } | undefined, body: Record<string, unknown> | undefined,
    reload: () => Promise<DocumentSlotDto[]>,
  ): Promise<DocumentFileDto> {
    const slotId = slot.id;
    if (!file) throw problems.validation([{ path: '/file', code: 'required', message: 'Send the file as the multipart field "file".' }]);
    const replaces = typeof body?.replaces_file_group_id === 'string' && body.replaces_file_group_id !== '' ? body.replaces_file_group_id : null;
    if (replaces !== null && !uuidSchema.safeParse(replaces).success) throw problems.validation([{ path: '/replaces_file_group_id', code: 'invalid', message: 'Not a uuid.' }]);
    // who and when, before any byte is stored
    if (!slot.can_upload) {
      if (owner.closed_detail) throw new ProblemException(409, 'invalid_transition', { detail: owner.closed_detail });
      if (['approved', 'in_review', 'not_required'].includes(slot.status)) throw new ProblemException(409, 'invalid_transition', { detail: `This slot is ${slot.status} and takes no new file.` });
      throw new ProblemException(403, 'not_eligible_holder', { detail: `You are not a holder of the level the ${owner.kind === 'task' ? 'task' : owner.kind === 'record' ? 'record' : 'screen'} is at.` });
    }
    const limit = slot.max_size_mb * 1024 * 1024;
    if (file.buffer.length > limit) {
      throw new ProblemException(413, 'file_too_large', { detail: `The file is larger than the ${slot.max_size_mb} MB this document allows.`, extra: { max_size_mb: slot.max_size_mb } });
    }
    const sn = sniff(file.buffer, file.originalname);
    if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: sn.detail, extra: { reason: sn.reason }, errors: [{ path: '/file', code: sn.reason, message: sn.detail }] });
    if (!formatAllowed(sn, slot.formats)) {
      const msg = `A ${sn.ext} file is not allowed here: use ${slot.formats.join(', ')}.`;
      throw new ProblemException(422, 'file_rejected', { detail: msg, extra: { reason: 'format_not_allowed', allowed: slot.formats }, errors: [{ path: '/file', code: 'format_not_allowed', message: msg }] });
    }
    if (slot.kind === 'photo') {
      const pr = await this.photoRules(slotId);
      if (pr.formats && !pr.formats.includes(sn.ext.toUpperCase().replace('JPEG', 'JPG'))) {
        const msg = `Photos must be ${pr.formats.join(', ')}.`;
        throw new ProblemException(422, 'file_rejected', { detail: msg, extra: { reason: 'format_not_allowed', allowed: pr.formats }, errors: [{ path: '/file', code: 'format_not_allowed', message: msg }] });
      }
      if (pr.maxMb && file.buffer.length > pr.maxMb * 1024 * 1024) {
        throw new ProblemException(413, 'file_too_large', { detail: `A photo may be ${pr.maxMb} MB at most.`, extra: { max_size_mb: pr.maxMb } });
      }
    }
    const current = slot.files.filter((f) => f.is_current).length;
    if (replaces === null && slot.max_files !== null && current >= slot.max_files) {
      const msg = `The slot holds ${slot.max_files} file(s) at most: replace one.`;
      throw new ProblemException(422, 'file_rejected', { detail: msg, extra: { reason: 'too_many_files' }, errors: [{ path: '/file', code: 'too_many_files', message: msg }] });
    }
    const capture = sn.image && ['jpg', 'tiff', 'heic'].includes(sn.ext) ? readExifDate(file.buffer) : null;
    // MB-02: the stamp of the in-app camera (photo slots) is stored with the file and drawn on the image; the capture date above came from the original bytes
    const parsedStamp = parseStamp(body?.stamp);
    if (parsedStamp.errors.length) throw problems.validation(parsedStamp.errors);
    let bytes = file.buffer;
    let stampMeta: Record<string, unknown> | null = null;
    if (parsedStamp.stamp && slot.kind === 'photo') {
      // the site fields and the engineer are written from the database, never taken from the client
      const trusted = await serverStamp(this.db.tx, parsedStamp.stamp, owner.site_code, { taskId: owner.kind === 'task' ? owner.key : null, fallback: null });
      const burned = sn.image ? await burnStamp(file.buffer, sn.mime, trusted) : null;
      const usable = burned !== null && burned.length <= limit;
      if (usable) bytes = burned;
      stampMeta = { ...trusted, burned_in: usable };
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const key = newObjectKey('docs');
    const storedName = displayName({ site_code: owner.site_code, task_code: owner.name_code, doc_code: slot.doc_code, candidate_label: slot.candidate_label, approved_date: null, uploaded_at: new Date(), ext: sn.ext, version: 1, is_current: true });
    await this.storage.store.put(key, bytes);
    let fileId: string;
    try {
      const meta = {
        storage_key: key, original_name: cleanOriginalName(file.originalname) || 'file', stored_name: storedName, mime_type: sn.mime, ext: sn.ext,
        size_bytes: bytes.length, sha256, stamp: stampMeta, replaces_file_group_id: replaces, capture_date: capture ? capture.toISOString() : null,
        unknown_capture_date: slot.kind === 'photo' && sn.image && capture === null,
      };
      fileId = await this.call(async () => {
        const r = await this.db.tx.$queryRaw<{ r: { file_id: string } }[]>(Prisma.sql`SELECT doc_attach_file(${slotId}::uuid, ${JSON.stringify(meta)}::jsonb) AS r`);
        return (r[0] as { r: { file_id: string } }).r.file_id;
      });
    } catch (e) {
      await this.storage.store.remove(key).catch(() => undefined);
      throw e;
    }
    // Media geotag (0477): the point, the capture time and the media kind of an image are read from the bytes in hand (never fails the upload)
    if (sn.image) await this.geo.record('document_file', fileId, bytes, sn.mime);
    // 0555: the uploader may mark this version as the signed and the stamped copy (form fields signed and stamped)
    const flag = (v: unknown) => v === true || v === 'true' || v === '1';
    if (body && (body.signed !== undefined || body.stamped !== undefined)) {
      await this.call(() => this.db.tx.$queryRaw(Prisma.sql`SELECT doc_mark_file(${fileId}::uuid, ${flag(body.signed)}::boolean, ${flag(body.stamped)}::boolean)`));
    }
    const after = (await reload()).find((s) => s.id === slotId);
    const dto = after?.files.find((f) => f.id === fileId);
    if (!dto) throw problems.notFound();
    return dto;
  }

  private async photoRules(slotId: string): Promise<{ formats: string[] | null; maxMb: number | null }> {
    const r = await this.db.tx.$queryRaw<{ pr: { formats?: string[]; max_size_mb?: number } | null }[]>(Prisma.sql`SELECT doc_slot_spec(${slotId}::uuid) -> 'photo_rules' AS pr`);
    const pr = r[0]?.pr;
    return { formats: pr && Array.isArray(pr.formats) && pr.formats.length > 0 ? pr.formats.map((x) => x.toUpperCase()) : null, maxMb: pr && typeof pr.max_size_mb === 'number' ? pr.max_size_mb : null };
  }

  /**
   * Item 20 (1902): the one SQL test for "may this caller get a restricted file in bulk or as a preview". A restricted file is for the
   * System Admin, its uploader or a holder of document_types view in its region (all regions when the right is not region-limited); a task
   * holder opens it one by one through download(), where the database gate (doc_restricted_gate) decides. Aliases: f = document_files,
   * s = document_slots, dt = document_types. Used by the zip export and by the media gallery, its thumbnails and its zip export.
   */
  async classificationOkSql(): Promise<Prisma.Sql> {
    const dview = await this.access.regions('document_types', 'view');
    return Prisma.sql`(dt.classification <> 'restricted' OR coalesce(app_actor_is_system_admin(), false) OR f.uploaded_by = app_actor() OR ${dview === null}::boolean OR s.region_id = ANY(${dview ?? []}::int[]))`;
  }

  // ----------------------------------------------------------------------------------------------------------------- register scope
  /**
   * Files in register-record slots (Q131) are visible only to callers who also hold the register's own module (view) in the slot's
   * region AND project scope (12312); the Documents screen grant alone is not enough (security review of 0047).
   * A slot whose site has no project is global. Returns one SQL condition on `s`.
   */
  async registerScopeSql(everything = false): Promise<Prisma.Sql> {
    if (everything) return Prisma.sql`true`;
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>(Prisma.sql`SELECT register_key, module_key FROM register_definitions`);
    const byModule = new Map<string, string[]>();
    for (const d of defs) byModule.set(d.module_key, [...(byModule.get(d.module_key) ?? []), d.register_key]);
    const allKeys: string[] = [];
    const parts: Prisma.Sql[] = [Prisma.sql`s.register_key IS NULL`];
    for (const [module, keys] of byModule) {
      const r = await this.access.regions(module, 'view');
      const projs = await this.access.projects(module, 'view');
      if (r === null && projs === null) { allKeys.push(...keys); continue; }
      if (r !== null && r.length === 0) continue;
      const region = r === null ? Prisma.sql`true` : Prisma.sql`(s.region_id = ANY(${r}::int[]) OR s.is_global)`;
      const project = projs === null ? Prisma.sql`true`
        : Prisma.sql`(s.site_id IS NULL OR NOT EXISTS (SELECT 1 FROM sites ps WHERE ps.id = s.site_id AND ps.project_id IS NOT NULL AND ps.project_id <> ALL(${projs}::uuid[])))`;
      parts.push(Prisma.sql`(s.register_key = ANY(${keys}::text[]) AND ${region} AND ${project})`);
    }
    if (allKeys.length > 0) parts.push(Prisma.sql`s.register_key = ANY(${allKeys}::text[])`);
    return Prisma.sql`(${Prisma.join(parts, ' OR ')})`;
  }

  // ----------------------------------------------------------------------------------------------------------------- download

  /** Download scope: `download_documents` on the Documents screen, by region. null = every region. */
  async downloadRegions(): Promise<number[] | null> {
    return this.access.requireRegions(SITE_DOCS, 'download_documents');
  }

  async download(auth: AuthContext, fileId: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    const regions = await this.downloadRegions();
    if (!uuidSchema.safeParse(fileId).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<(FileRow & { site_id: string; region_id: number; site_code: string; task_code: string | null; doc_code: string; candidate_label: string | null; slot_status: string })[]>(Prisma.sql`
      SELECT f.id::text AS id, f.slot_id::text AS slot_id, f.file_group_id::text AS file_group_id, f.version, f.is_current, f.original_name, f.stored_name, f.ext, f.mime_type, f.size_bytes, f.sha256,
        f.uploaded_by::text AS uploaded_by, f.uploaded_at, f.approved_date::text AS approved_date, f.capture_date, f.unknown_capture_date, f.superseded_by::text AS superseded_by, f.withdrawn_at, f.storage_key,
        s.site_id::text AS site_id, s.region_id, si.site_code, coalesce(td.code, upper(s.register_key)) AS task_code, dt.code AS doc_code, s.candidate_label, s.status::text AS slot_status,
        ${ORD} AS ord
      FROM document_files f JOIN document_slots s ON s.id = f.slot_id LEFT JOIN sites si ON si.id = s.site_id JOIN document_types dt ON dt.id = s.doc_type_id
      LEFT JOIN task_instances ti ON ti.id = s.task_id LEFT JOIN task_definitions td ON td.id = ti.task_def_id
      WHERE f.id = ${fileId}::uuid AND ${await this.registerScopeSql()}`);
    const f = rows[0] as (typeof rows)[number] & { storage_key?: string } | undefined;
    if (f && f.site_code === null) f.site_code = 'GLOBAL';
    if (!f || (regions !== null && f.region_id !== null && !regions.includes(f.region_id))) {
      const photo = await this.downloadSnagPhoto(fileId, regions);
      return photo ?? this.downloadBlank(fileId, regions);
    }
    const name = displayName({ site_code: f.site_code, task_code: f.task_code, doc_code: f.doc_code, candidate_label: f.candidate_label, approved_date: f.approved_date, uploaded_at: f.uploaded_at, ext: f.ext ?? 'bin', version: f.version, is_current: f.is_current, ordinal: f.ord });
    // The audit row first, in the request transaction that commits before the response body is sent.
    await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_audit('document_file_download', 'document_file', ${f.id}::text, ${f.site_id}::uuid, ${f.region_id}::int,
      ${JSON.stringify({ file_id: f.id, download_name: name, original_name: f.original_name, version: f.version, is_current: f.is_current, size_bytes: Number(f.size_bytes), sha256: f.sha256, slot_status: f.slot_status })}::jsonb)`);
    void auth;
    const stream = await this.storage.store.get(f.storage_key as string);
    return {
      file: new StreamableFile(stream, { type: f.mime_type, disposition: attachmentHeader(name), length: Number(f.size_bytes) }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    };
  }

  /**
   * A short signed download link for one file (file protection item 9): creation needs the same
   * download right and region visibility as download(); the link itself (HMAC, expiry from the
   * storage.protection setting, recorded nonce) is the authority at redemption.
   */
  async createDownloadLink(auth: AuthContext, fileId: string): Promise<{ url: string; expires_at: string }> {
    void auth;
    const regions = await this.downloadRegions();
    if (!uuidSchema.safeParse(fileId).success) throw problems.notFound();
    // The mint gate is the download gate, plus the restricted-classification test (a link is redeemed
    // without a session, so it must never widen a restricted file beyond its download audience):
    // register scope for document files, the Quality module for
    // snag photos, and a non-empty download region set for blank forms. A link must never widen access.
    const doc = await this.db.tx.$queryRaw<{ region_id: number | null }[]>(Prisma.sql`
      SELECT s.region_id FROM document_files f JOIN document_slots s ON s.id = f.slot_id
      JOIN document_types dt ON dt.id = s.doc_type_id
      WHERE f.id = ${fileId}::uuid AND ${await this.registerScopeSql()} AND ${await this.classificationOkSql()}`);
    if (doc[0]) {
      if (regions !== null && doc[0].region_id !== null && !regions.includes(doc[0].region_id)) throw problems.notFound();
    } else {
      const snag = await this.db.tx.$queryRaw<{ region_id: number }[]>(Prisma.sql`
        SELECT s.region_id FROM snag_photos p JOIN snags s ON s.id = p.snag_id WHERE p.id = ${fileId}::uuid`);
      if (snag[0]) {
        if (regions !== null && !regions.includes(snag[0].region_id)) throw problems.notFound();
        const quality = await this.access.regions('quality', 'view');
        if (quality !== null && !quality.includes(snag[0].region_id)) throw problems.notFound();
      } else {
        const blank = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT b.id::text AS id FROM document_blank_forms b WHERE b.id = ${fileId}::uuid`);
        if (!blank[0] || (regions !== null && regions.length === 0)) throw problems.notFound();
      }
    }
    const settings = storageProtectionSettings();
    const link = mintDownloadLink(this.config.contextKey, fileId, settings.download_link_ttl_minutes);
    await this.db.tx.$executeRaw(Prisma.sql`SELECT download_link_create(${link.nonce}::uuid, ${fileId}::uuid, ${link.expires_at}::timestamptz)`);
    return { url: `/files/download?token=${encodeURIComponent(link.token)}`, expires_at: link.expires_at };
  }

  /** Redeems a signed download link: signature, expiry and the recorded nonce (one-time when the setting says so), then the safe download headers. */
  async downloadByLink(token: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    const verdict = verifyDownloadLink(this.config.contextKey, token);
    if (!verdict.ok) throw problems.notFound('The download link is not valid or has expired.');
    const redeemed = await this.db.client.$queryRaw<{ download_link_redeem: boolean }[]>(
      Prisma.sql`SELECT download_link_redeem(${verdict.payload.nonce}::uuid, ${verdict.payload.file_id}::uuid)`);
    if (redeemed[0]?.download_link_redeem !== true) throw problems.notFound('The download link is not valid or has expired.');
    const fileId = verdict.payload.file_id;
    const rows = await this.db.client.$queryRaw<{ original_name: string; ext: string | null; mime_type: string; size_bytes: bigint; storage_key: string }[]>(Prisma.sql`
      SELECT f.original_name, f.ext, f.mime_type, f.size_bytes, f.storage_key FROM document_files f WHERE f.id = ${fileId}::uuid
      UNION ALL SELECT 'snag-photo', p.ext, p.mime_type, p.size_bytes, p.storage_key FROM snag_photos p WHERE p.id = ${fileId}::uuid
      UNION ALL SELECT b.original_name, b.ext, b.mime_type, b.size_bytes, b.storage_key FROM document_blank_forms b WHERE b.id = ${fileId}::uuid`);
    const f = rows[0];
    if (!f) throw problems.notFound('The download link is not valid or has expired.');
    const name = cleanOriginalName(f.original_name) || `download.${f.ext ?? 'bin'}`;
    const stream = await this.storage.store.get(f.storage_key);
    return {
      file: new StreamableFile(stream, { type: f.mime_type, disposition: attachmentHeader(name), length: Number(f.size_bytes) }),
      headers: {
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
        'Content-Security-Policy': 'sandbox', 'Referrer-Policy': 'no-referrer',
      },
    };
  }

  /** A QC snag photo (Q132), served through the same download path and audit (SnagPhoto.file_id). Null when the id is not a visible snag photo. */
  private async downloadSnagPhoto(id: string, regions: number[] | null): Promise<{ file: StreamableFile; headers: Record<string, string> } | null> {
    const rows = await this.db.tx.$queryRaw<{ id: string; snag_id: string; site_id: string; region_id: number; site_code: string; project_id: string | null; scope: string; storage_key: string; mime_type: string; ext: string | null; size_bytes: bigint; sha256: string; uploaded_at: Date; shot_type: string | null }[]>(Prisma.sql`
      SELECT p.id::text AS id, p.snag_id::text AS snag_id, s.site_id::text AS site_id, s.region_id, si.site_code, si.project_id::text AS project_id, s.scope, p.storage_key, p.mime_type, p.ext, p.size_bytes, p.sha256, p.uploaded_at, p.shot_type
      FROM snag_photos p JOIN snags s ON s.id = p.snag_id JOIN sites si ON si.id = s.site_id WHERE p.id = ${id}::uuid`);
    const p = rows[0];
    if (!p || (regions !== null && !regions.includes(p.region_id))) return null;
    // a snag photo also needs the Quality module (view) in the snag's region, not only the Documents grant (security review of 0047)
    const quality = await this.access.regions('quality', 'view');
    if (quality !== null && !quality.includes(p.region_id)) return null;
    // And the quality project door (12312): a snag photo of an excluded project is absent.
    const projs = await this.access.projects('quality', 'view');
    if (projs !== null && p.project_id !== null && !projs.includes(p.project_id)) return null;
    const name = displayName({ site_code: p.site_code, task_code: `SNAG-${p.scope}`, doc_code: p.snag_id.slice(0, 8).toUpperCase(), candidate_label: p.shot_type, approved_date: null, uploaded_at: p.uploaded_at, ext: p.ext ?? 'jpg', version: 1, is_current: true });
    await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_audit('document_file_download', 'snag_photo', ${p.id}::text, ${p.site_id}::uuid, ${p.region_id}::int,
      ${JSON.stringify({ photo_id: p.id, snag_id: p.snag_id, download_name: name, sha256: p.sha256, size_bytes: Number(p.size_bytes) })}::jsonb)`);
    return {
      file: new StreamableFile(await this.storage.store.get(p.storage_key), { type: p.mime_type, disposition: attachmentHeader(name), length: Number(p.size_bytes) }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    };
  }

  private async downloadBlank(id: string, regions: number[] | null): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    // A blank form has no site or region: it needs the download right on Documents in at least one region (second layer over row-level security).
    if (regions !== null && regions.length === 0) throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot use documents.' });
    const rows = await this.db.tx.$queryRaw<{ id: string; doc_type_id: string; code: string; original_name: string; storage_key: string; mime_type: string; ext: string; size_bytes: bigint; sha256: string }[]>(Prisma.sql`
      SELECT b.id::text AS id, b.doc_type_id::text AS doc_type_id, dt.code, b.original_name, b.storage_key, b.mime_type, b.ext, b.size_bytes, b.sha256
      FROM document_blank_forms b JOIN document_types dt ON dt.id = b.doc_type_id WHERE b.id = ${id}::uuid`);
    const b = rows[0];
    if (!b) throw problems.notFound('The file does not exist or is not visible to you.');
    const name = `${b.code.replace(/[^A-Za-z0-9-]/g, '-')}_BLANK-FORM.${b.ext}`;
    await this.db.tx.$executeRaw(Prisma.sql`SELECT doc_audit('document_blank_form_download', 'document_type', ${b.doc_type_id}::text, NULL, NULL,
      ${JSON.stringify({ blank_form_id: b.id, download_name: name, sha256: b.sha256 })}::jsonb)`);
    return {
      file: new StreamableFile(await this.storage.store.get(b.storage_key), { type: b.mime_type, disposition: attachmentHeader(name), length: Number(b.size_bytes) }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    };
  }

  /** The blank form file id of a document type (null when it has none). */
  async blankFormId(docTypeId: string): Promise<string> {
    if (!uuidSchema.safeParse(docTypeId).success) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`SELECT blank_form_file_id::text AS id FROM document_types WHERE id = ${docTypeId}::uuid`);
    const id = r[0]?.id;
    if (!id) throw problems.notFound('The document has no blank form.');
    return id;
  }

  // ----------------------------------------------------------------------------------------------------------------- list

  /** Filter conditions shared by the list and the zip export. */
  filterSql(q: Query, regions: number[] | null): Prisma.Sql[] {
    const conds: Prisma.Sql[] = [Prisma.sql`true`];
    // Q228: a global record's slot has no region; its visibility comes from the register's module (registerScopeSql)
    if (regions !== null) conds.push(Prisma.sql`(s.region_id = ANY(${regions}::int[]) OR s.is_global)`);
    const site = oneParam(q, 'site_id');
    if (site !== undefined) {
      if (!uuidSchema.safeParse(site).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'Not a uuid.' }]);
      conds.push(Prisma.sql`s.site_id = ${site}::uuid`);
    }
    const arr = (key: string): string[] => {
      const v = q[key];
      if (v === undefined) return [];
      return (Array.isArray(v) ? v : [v]).map((x) => String(x)).filter((x) => x !== '');
    };
    const regionIds = arr('region_id').map((x) => (/^[0-9]{1,2}$/.test(x) ? Number(x) : Number.NaN));
    if (regionIds.some(Number.isNaN)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'region_id is an integer.' }]);
    if (regionIds.length > 0) conds.push(Prisma.sql`s.region_id = ANY(${regionIds}::int[])`);
    const stage = oneParam(q, 'stage_code');
    if (stage !== undefined) conds.push(Prisma.sql`st.code = ${stage}`);
    const task = oneParam(q, 'task_code');
    if (task !== undefined) conds.push(Prisma.sql`td.code = ${task}`);
    const docs = arr('doc_code');
    if (docs.length > 0) conds.push(Prisma.sql`dt.code = ANY(${docs}::text[])`);
    const kind = oneParam(q, 'kind');
    if (kind !== undefined) {
      if (kind === 'generated_form') conds.push(Prisma.sql`dt.form_kind IS NOT NULL`);
      else if (['scanned_document', 'photo', 'email', 'report', 'excel_template'].includes(kind)) conds.push(Prisma.sql`dt.kind::text = ${kind} AND dt.form_kind IS NULL`);
      else throw problems.validation([{ path: '/kind', code: 'invalid', message: 'Unknown kind.' }]);
    }
    const status = oneParam(q, 'slot_status');
    if (status !== undefined) {
      if (!['uploaded', 'in_review', 'approved', 'rejected', 'missing'].includes(status)) throw problems.validation([{ path: '/slot_status', code: 'invalid', message: 'Unknown status.' }]);
      conds.push(Prisma.sql`s.status::text = ${status}`);
    }
    const by = oneParam(q, 'uploaded_by');
    if (by !== undefined) {
      if (!uuidSchema.safeParse(by).success) throw problems.validation([{ path: '/uploaded_by', code: 'invalid', message: 'Not a uuid.' }]);
      conds.push(Prisma.sql`f.uploaded_by = ${by}::uuid`);
    }
    for (const [key, op] of [['uploaded_from', '>='], ['uploaded_to', '<']] as const) {
      const v = oneParam(q, key);
      if (v === undefined) continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw problems.validation([{ path: `/${key}`, code: 'invalid', message: `${key} is a date (YYYY-MM-DD).` }]);
      conds.push(op === '>=' ? Prisma.sql`f.uploaded_at >= ${v}::date` : Prisma.sql`f.uploaded_at < (${v}::date + 1)`);
    }
    const text = oneParam(q, 'q');
    if (text) conds.push(Prisma.sql`(si.site_code ILIKE ${likePattern(text)} OR dt.name_en ILIKE ${likePattern(text)} OR dt.code ILIKE ${likePattern(text)} OR f.original_name ILIKE ${likePattern(text)})`);
    const group = oneParam(q, 'file_group_id');
    if (group !== undefined) {
      if (!uuidSchema.safeParse(group).success) throw problems.validation([{ path: '/file_group_id', code: 'invalid', message: 'Not a uuid.' }]);
      conds.push(Prisma.sql`f.file_group_id = ${group}::uuid`);
    } else if (!boolParam(q, 'include_superseded')) {
      conds.push(Prisma.sql`f.is_current`);
    }
    return conds;
  }

  static readonly LIST_FROM = Prisma.sql`
    FROM document_files f JOIN document_slots s ON s.id = f.slot_id LEFT JOIN sites si ON si.id = s.site_id JOIN document_types dt ON dt.id = s.doc_type_id
    LEFT JOIN task_instances ti ON ti.id = s.task_id LEFT JOIN task_definitions td ON td.id = ti.task_def_id LEFT JOIN stage_definitions st ON st.id = td.stage_id`;

  async list(auth: AuthContext, q: Query) {
    const regions = await this.access.requireRegions(SITE_DOCS, 'view');
    const limit = parseLimit(q.limit);
    const cur = decodeCursor(typeof q.cursor === 'string' ? q.cursor : undefined, 2);
    const conds = this.filterSql(q, regions);
    conds.push(await this.registerScopeSql());
    if (cur) conds.push(Prisma.sql`(f.uploaded_at, f.id) < (${cur[0]}::timestamptz, ${cur[1]}::uuid)`);
    const rows = await this.db.tx.$queryRaw<(FileRow & {
      site_id: string; region_id: number; site_code: string; site_name: string | null; task_id: string | null; task_code: string | null; task_name: string | null; stage_code: string | null;
      stage_name: string | null; doc_code: string; doc_name_en: string; doc_name_ar: string | null; kind: string; form_kind: string | null; candidate_label: string | null; slot_status: string; cur_text: string;
      register_key: string | null; register_entity_id: string | null;
    })[]>(Prisma.sql`
      SELECT f.id::text AS id, f.slot_id::text AS slot_id, f.file_group_id::text AS file_group_id, f.version, f.is_current, f.original_name, f.stored_name, f.ext, f.mime_type, f.size_bytes, f.sha256,
        f.uploaded_by::text AS uploaded_by, f.uploaded_at, to_char(f.uploaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cur_text, f.approved_date::text AS approved_date, f.capture_date,
        f.unknown_capture_date, f.superseded_by::text AS superseded_by, f.withdrawn_at,
        s.site_id::text AS site_id, s.region_id, coalesce(si.site_code, 'GLOBAL') AS site_code, si.name AS site_name, ti.id::text AS task_id, td.code AS task_code, td.name_en AS task_name, st.code AS stage_code, st.name_en AS stage_name,
        dt.code AS doc_code, dt.name_en AS doc_name_en, dt.name_ar AS doc_name_ar, dt.kind::text AS kind, dt.form_kind, s.candidate_label, s.status::text AS slot_status,
        s.register_key, s.register_entity_id::text AS register_entity_id,
        ${ORD} AS ord
      ${DocumentsService.LIST_FROM}
      WHERE ${Prisma.join(conds, ' AND ')} ORDER BY f.uploaded_at DESC, f.id DESC LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const refs = await this.view.userRefs([...new Set(page.map((r) => r.uploaded_by))]);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        file: this.fileDto(r, refs, { site_code: r.site_code, task_code: r.task_code ?? (r.register_key ? r.register_key.toUpperCase() : null), doc_code: r.doc_code, candidate_label: r.candidate_label, ordinal: r.ord }),
        slot_id: r.slot_id,
        slot_status: r.slot_status,
        candidate_label: r.candidate_label,
        doc_code: r.doc_code,
        doc_name_en: r.doc_name_en,
        doc_name_ar: r.doc_name_ar,
        kind: r.form_kind ? 'generated_form' : r.kind,
        task_id: r.task_id,
        task_code: r.task_code,
        task_name: r.task_name,
        stage_code: r.stage_code,
        stage_name: r.stage_name,
        site_id: r.site_id,
        site_code: r.site_code,
        site_name: r.site_name,
        region_id: r.region_id,
        register_key: r.register_key,
        register_entity_id: r.register_entity_id,
      })),
      page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.cur_text, last.id]) : null },
    };
  }
}
