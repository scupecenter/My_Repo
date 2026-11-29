import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import type { UploadedFile } from '../templates/upload.interceptor';
import { readFreeLayout } from './free-layout';
import { classifyTable, type InboxConfig, type InboxTablePlan } from './inbox-classify';

/**
 * Q207: the template mapping screen (the task fields the stream templates and the Master sheet carry), and Q8 / Q10: the role and region aliases the
 * legacy import uses. Reads need view on templates; the writes are decided by the database (templates edit for all regions, a reason, audited).
 */

const SCENARIOS = ['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation'] as const;

const change = z
  .object({
    op: z.enum(['upsert', 'deactivate']),
    task_code: z.string().min(1).max(20),
    field_key: z.string().min(1).max(110),
    label: z.string().max(80).optional(),
    label_ar: z.string().max(80).nullable().optional(),
    field_type: z.enum(['text', 'number', 'date', 'list', 'yes_no']).optional(),
    options: z.array(z.string().min(1).max(80)).max(50).nullable().optional(),
    master_col: z.string().regex(/^[A-Z]{1,3}$/).nullable().optional(),
    read_only: z.boolean().optional(),
    scenarios: z.array(z.enum(SCENARIOS)).min(1).max(5).nullable().optional(),
    projection: z.enum(['earliest', 'latest']).nullable().optional(),
  })
  .strict();
const mappingBody = z.object({ changes: z.array(change).min(1).max(200), reason: z.string().max(500), dry_run: z.boolean().default(false) }).strict();

const headerAliasBody = z
  .object({
    register: z.string().trim().min(1).max(60),
    template_header: z.string().trim().min(1).max(200),
    alias: z.string().trim().min(1).max(120),
    is_active: z.boolean().default(true),
    reason: z.string().max(500),
  })
  .strict();


const stageBody = z
  .object({
    kind: z.enum(['site', 'contractor', 'user']),
    values: z.array(z.union([z.string().max(200), z.object({ value: z.string().max(200), source: z.string().max(200).optional() }).strict()])).min(1).max(500),
    batch: z.string().trim().max(80).optional(),
  })
  .strict();

const decideBody = z
  .object({
    action: z.enum(['accept', 'reject']),
    ids: z.array(z.string().uuid()).min(1).max(500).optional(),
    target: z.string().trim().max(120).optional(),
    batch: z.string().trim().max(80).optional(),
    reason: z.string().max(500),
  })
  .strict();

const headerAliasBody = z
  .object({
    register: z.string().trim().min(1).max(60),
    template_header: z.string().trim().min(1).max(200),
    alias: z.string().trim().min(1).max(120),
    is_active: z.boolean().default(true),
    reason: z.string().max(500),
  })
  .strict();

const ALIAS_KINDS = ['region', 'role', 'site', 'contractor', 'user'] as const;

const aliasBody = z
  .object({
    kind: z.enum(['region', 'role', 'site', 'contractor', 'user']),
    alias: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(80).optional(),
    target: z.string().max(60).nullable().optional(),
    status: z.enum(['ambiguous', 'unmapped']).optional(),
    is_active: z.boolean().default(true),
    note: z.string().max(500).nullable().optional(),
    reason: z.string().max(500),
  })
  .strict();

@Injectable()
export class MappingService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async call<T>(sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT map_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT map_call`;
      return rows[0]?.r as T;
    } catch (e) {
      const p = e instanceof ProblemException ? e : mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT map_call`;
      throw p;
    }
  }

  private async canEdit(): Promise<boolean> {
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT app_can('templates', 'edit') AS ok`);
    return r[0]?.ok === true;
  }

  /** GET /template-mapping: every task field (active and not), the Master columns a field may fill, and the tasks of the workflow in force. */
  async get(auth: AuthContext): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const fields = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT f.id::text AS id, f.task_code, f.field_key, f.label, f.label_ar, f.field_type, f.options, f.master_col, m.header AS master_header, f.read_only, f.is_active,
        f.scenarios, f.projection, f.list_catalogue
      FROM template_task_fields f LEFT JOIN master_columns m ON m.letter = f.master_col
      ORDER BY coalesce(m.ord, 5000), f.task_code COLLATE "C", f.field_key COLLATE "C"`);
    const columns = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT m.letter, m.header, m.owner, (SELECT count(*)::int FROM template_task_fields f WHERE f.master_col = m.letter AND f.is_active) AS fields
      FROM master_columns m WHERE m.is_active ORDER BY m.ord`);
    const tasks = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT td.code, td.name_en, td.name_ar, sd.stream_code AS stream, tpl_task_mode(td.code) AS mode
      FROM task_definitions td JOIN stage_definitions sd ON sd.id = td.stage_id AND sd.workflow_id = td.workflow_id
      WHERE td.workflow_id = tpl_active_workflow() AND td.is_active ORDER BY sd.seq, td.sort_order, td.code COLLATE "C"`);
    return { fields, master_columns: columns, tasks, can_edit: await this.canEdit() };
  }

  /** POST /template-mapping: test (dry_run) or save. */
  async save(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const body = parse(mappingBody, raw);
    const r = await this.call<Record<string, unknown>>(Prisma.sql`SELECT tpl_mapping_save(${JSON.stringify(body.changes)}::jsonb, ${body.reason}::text, ${body.dry_run}::boolean) AS r`);
    return r;
  }

  /** GET /import-aliases?kind=region|role|site|contractor|user */
  async aliases(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[]; can_edit: boolean }> {
    await this.access.requireModuleView(auth, 'templates');
    const kind = oneParam(q, 'kind') ?? 'region';
    if (!ALIAS_KINDS.includes(kind as (typeof ALIAS_KINDS)[number])) throw problems.validation([{ path: '/kind', code: 'invalid', message: 'kind is region, role, site, contractor or user.' }]);
    const items = kind === 'region'
      ? await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
          SELECT 'region' AS kind, a.alias, a.label, a.region_id::text AS target, r.name_en AS target_name, 'mapped' AS status, a.is_active, a.note, a.updated_at
          FROM region_aliases a JOIN regions r ON r.id = a.region_id ORDER BY r.id, a.alias`)
      : kind === 'role'
        ? await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
          SELECT 'role' AS kind, a.alias, a.label, ro.code AS target, ro.name_en AS target_name, a.status, a.is_active, a.note, a.updated_at
          FROM role_aliases a LEFT JOIN roles ro ON ro.id = a.role_id ORDER BY a.label`)
        : await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
          SELECT a.kind, a.alias, a.label, t.code AS target, t.name AS target_name, 'mapped' AS status, a.is_active, a.note, a.updated_at
          FROM entity_aliases a CROSS JOIN LATERAL (
            SELECT s.site_code::text AS code, s.name::text AS name FROM sites s WHERE a.kind = 'site' AND s.id = a.target_id
            UNION ALL SELECT e.name::text, e.name::text FROM external_parties e WHERE a.kind = 'contractor' AND e.id = a.target_id
            UNION ALL SELECT u.email::text, u.display_name::text FROM users u WHERE a.kind = 'user' AND u.id = a.target_id) t
          WHERE a.kind = ${kind}::text ORDER BY a.label, a.alias`);
    return { items, can_edit: await this.canEdit() };
  }

  /** GET /import-header-aliases?register= : the column names a register import also accepts (DI-15). */
  async headerAliases(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[]; can_edit: boolean }> {
    await this.access.requireModuleView(auth, 'templates');
    const reg = oneParam(q, 'register') ?? null;
    const items = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT register, template_header, alias, label, is_active, updated_at FROM register_header_aliases
      WHERE (${reg}::text IS NULL OR register = ${reg}::text) ORDER BY register, template_header, label`);
    return { items, can_edit: await this.canEdit() };
  }

  /** PUT /import-header-aliases: one written column name (create or change; switched off, never deleted). */
  async saveHeaderAlias(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const b = parse(headerAliasBody, raw);
    return this.call<Record<string, unknown>>(Prisma.sql`
      SELECT imp_header_alias_save(${b.register}::text, ${b.template_header}::text, ${b.alias}::text, ${b.is_active}::boolean, ${b.reason}::text) AS r`);
  }

  /** PUT /import-aliases: one alias (create or change). */
  async saveAlias(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const b = parse(aliasBody, raw);
    if (b.kind === 'site' || b.kind === 'contractor' || b.kind === 'user') {
      await this.call<Record<string, unknown>>(Prisma.sql`
        SELECT imp_entity_alias_save(${b.kind}::text, ${b.alias}::text, ${b.label ?? b.alias}::text, ${b.target ?? null}::text, ${b.is_active}::boolean,
          ${b.note ?? null}::text, ${b.reason}::text) AS r`);
    } else {
      await this.call<Record<string, unknown>>(Prisma.sql`
        SELECT imp_alias_save(${b.kind}::text, ${b.alias}::text, ${b.label ?? b.alias}::text, ${b.target ?? null}::text, ${b.status ?? null}::text, ${b.is_active}::boolean,
          ${b.note ?? null}::text, ${b.reason}::text) AS r`);
    }
    const entityKind = b.kind === 'site' || b.kind === 'contractor' || b.kind === 'user';
    const key = entityKind ? (await this.db.tx.$queryRaw<{ k: string }[]>(Prisma.sql`SELECT alias_norm(${b.alias}::text) AS k`))[0]?.k : b.alias.trim().toLowerCase();
    const list = await this.aliases(auth, { kind: b.kind });
    const item = list.items.find((x) => (x as { alias: string }).alias === key);
    if (!item) throw problems.notFound();
    return item as Record<string, unknown>;
  }

  /** GET /import-header-aliases?register= : the column names a register import also accepts (DI-15). */
  async headerAliases(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[]; can_edit: boolean }> {
    await this.access.requireModuleView(auth, 'templates');
    const reg = oneParam(q, 'register') ?? null;
    const items = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT register, template_header, alias, label, is_active, updated_at FROM register_header_aliases
      WHERE (${reg}::text IS NULL OR register = ${reg}::text) ORDER BY register, template_header, label`);
    return { items, can_edit: await this.canEdit() };
  }

  /** PUT /import-header-aliases: one written column name (create or change; switched off, never deleted). */
  async saveHeaderAlias(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const b = parse(headerAliasBody, raw);
    return this.call<Record<string, unknown>>(Prisma.sql`
      SELECT imp_header_alias_save(${b.register}::text, ${b.template_header}::text, ${b.alias}::text, ${b.is_active}::boolean, ${b.reason}::text) AS r`);
  }

  /** GET /import-intake?status=&kind=&batch=&limit= : the review queue of the data intake (DI-3). */
  async intakeQueue(auth: AuthContext, q: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const limit = Number(oneParam(q, 'limit') ?? 100);
    return this.call<Record<string, unknown>>(Prisma.sql`
      SELECT intake_queue(${oneParam(q, 'status') ?? 'pending'}::text, ${oneParam(q, 'kind') ?? null}::text, ${oneParam(q, 'batch') ?? null}::text,
        ${Number.isFinite(limit) ? Math.trunc(limit) : 100}::int) AS r`);
  }

  /** POST /import-intake/stage : names from a file, scored by the match engine and put in the queue. Links nothing. */
  async intakeStage(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const b = parse(stageBody, raw);
    return this.call<Record<string, unknown>>(Prisma.sql`
      SELECT intake_stage(${b.kind}::text, ${JSON.stringify(b.values)}::jsonb, ${b.batch ?? null}::text) AS r`);
  }

  /**
   * POST /import-intake/inbox (DI-7): a spreadsheet is read by the free layout reader, each table is classified by the rules of imports.inbox and its names go to the
   * review queue (intake_stage, templates edit for all regions). dry=true only shows the plan. Nothing is linked or accepted here.
   */
  async intakeInbox(auth: AuthContext, file: UploadedFile | undefined, dry: boolean, batch: string | undefined): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    if (!file || file.size === 0) throw problems.validation([{ path: '/file', code: 'required', message: 'Send the spreadsheet as the form field "file".' }]);
    const cfgRows = await this.db.tx.$queryRaw<{ j: InboxConfig & { enabled: boolean } }[]>(Prisma.sql`SELECT imports_inbox_cfg() AS j`);
    const cfg = cfgRows[0]!.j;
    if (!cfg.enabled) throw problems.validation([{ path: '/file', code: 'disabled', message: 'The file inbox is switched off in Settings, Imports.' }]);
    const read = readFreeLayout(file.originalname, file.buffer);
    if (!read.ok) throw problems.validation([{ path: '/file', code: read.reason, message: read.detail }]);
    const plans: InboxTablePlan[] = read.sheets.flatMap((s) => s.tables.map((t) => classifyTable(t, cfg)));
    const batchName = (batch ?? file.originalname).slice(0, 80);
    const staged: Record<string, unknown>[] = [];
    if (!dry) {
      for (const k of ['site', 'contractor', 'user'] as const) {
        const values = plans.filter((p) => p.kind === k && !p.skipped_reason).flatMap((p) => p.values).slice(0, 500);
        if (!values.length) continue;
        staged.push({ kind: k, ...(await this.call<Record<string, unknown>>(Prisma.sql`
          SELECT intake_stage(${k}::text, ${JSON.stringify(values)}::jsonb, ${batchName}::text) AS r`)) });
      }
    }
    return {
      dry, batch: batchName,
      tables: plans.map((p) => ({ sheet: p.sheet, header_row: p.header_row, kind: p.kind, column: p.column, score: p.score, names: p.values.length, rows: p.rows, skipped_reason: p.skipped_reason })),
      staged,
    };
  }

  /** POST /import-intake/decide : accept (an entity alias and the decision, nothing else) or reject rows; no ids means every pre-selected row. */
  async intakeDecide(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const b = parse(decideBody, raw);
    return this.call<Record<string, unknown>>(Prisma.sql`
      SELECT intake_decide(${b.action}::text, ${b.ids ?? null}::uuid[], ${b.reason}::text, ${b.target ?? null}::text, ${b.batch ?? null}::text) AS r`);
  }

  /** GET /import-intake/duplicates?kind=&limit= : pairs of sites, contractors or people that look like one record (DI-5). Read only: nothing is merged. */
  async intakeDuplicates(auth: AuthContext, q: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const limit = Number(oneParam(q, 'limit') ?? 100);
    return this.call<Record<string, unknown>>(Prisma.sql`
      SELECT data_dedupe_suggestions(${oneParam(q, 'kind') ?? 'site'}::text, ${Number.isFinite(limit) ? Math.trunc(limit) : 100}::int) AS r`);
  }
}
