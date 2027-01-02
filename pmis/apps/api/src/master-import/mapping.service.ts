import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { readFreeLayout } from './free-layout';
import { classifyInbox, type InboxRule } from './inbox-classify';
import type { UploadedFile } from '../templates/upload.interceptor';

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

const ALIAS_KINDS = ['region', 'role', 'site', 'contractor', 'user', 'master_header'] as const;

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

  /** GET /import-aliases?kind=region|role|site|contractor|user|master_header (master_header is read only here: the renamed headers of the legacy Master import, U-26) */
  async aliases(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[]; can_edit: boolean }> {
    await this.access.requireModuleView(auth, 'templates');
    const kind = oneParam(q, 'kind') ?? 'region';
    if (!ALIAS_KINDS.includes(kind as (typeof ALIAS_KINDS)[number])) throw problems.validation([{ path: '/kind', code: 'invalid', message: 'kind is region, role, site, contractor, user or master_header.' }]);
    const items = kind === 'master_header'
      ? await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
          SELECT 'master_header' AS kind, a.alias, a.label, a.target_key AS target, m.header AS target_name, 'mapped' AS status, a.is_active, a.note, a.updated_at
          FROM entity_aliases a JOIN master_columns m ON m.letter = a.target_key WHERE a.kind = 'master_header' ORDER BY m.ord, a.alias`)
      : kind === 'region'
      ? await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
          SELECT 'region' AS kind, a.alias, a.label, a.region_id::text AS target, r.name_en AS target_name, 'mapped' AS status, a.is_active, a.note, a.updated_at, 'manual' AS source
          FROM region_aliases a JOIN regions r ON r.id = a.region_id ORDER BY r.id, a.alias`)
      : kind === 'role'
        ? await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
          SELECT 'role' AS kind, a.alias, a.label, ro.code AS target, ro.name_en AS target_name, a.status, a.is_active, a.note, a.updated_at, 'manual' AS source
          FROM role_aliases a LEFT JOIN roles ro ON ro.id = a.role_id ORDER BY a.label`)
        : await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
          SELECT a.kind, a.alias, a.label, t.code AS target, t.name AS target_name, 'mapped' AS status, a.is_active, a.note, a.updated_at, a.source
          FROM entity_aliases a CROSS JOIN LATERAL (
            SELECT s.site_code::text AS code, s.name::text AS name FROM sites s WHERE a.kind = 'site' AND s.id = a.target_id
            UNION ALL SELECT e.name::text, e.name::text FROM external_parties e WHERE a.kind = 'contractor' AND e.id = a.target_id
            UNION ALL SELECT u.email::text, u.display_name::text FROM users u WHERE a.kind = 'user' AND u.id = a.target_id) t
          WHERE a.kind = ${kind}::text ORDER BY a.label, a.alias`);
    // master_header is read only on this door (PUT refuses the kind), so it never reports can_edit
    return { items, can_edit: kind === 'master_header' ? false : await this.canEdit() };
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

  /** POST /import-intake/decide : accept (an entity alias and the decision, nothing else) or reject rows; no ids means every pre-selected row. */
  async intakeDecide(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    const b = parse(decideBody, raw);
    return this.call<Record<string, unknown>>(Prisma.sql`
      SELECT intake_decide(${b.action}::text, ${b.ids ?? null}::uuid[], ${b.reason}::text, ${b.target ?? null}::text, ${b.batch ?? null}::text) AS r`);
  }

  /**
   * POST /import-intake/inbox : a spreadsheet file for the file inbox (DI-7, migration 10032). The file is read by the free-layout reader
   * (DI-6) with the limits of the inbox setting, its tables are classified by the inbox rules, and — unless dry — the names of the site,
   * contractor and user tables are put in the review queue (intake_stage, 500 names per call, one batch per file). A plan (dry) writes nothing
   * and is allowed while the inbox is off; storing needs the inbox on (422 `inbox_disabled` otherwise). A file larger than the setting
   * (max_file_mb, 1 to 5 MB) is refused (413); a file that is not an .xlsx is refused (422). When names are stored, one audit row is written:
   * `inbox stored N names from file X` (the file name only, no content). Demand and project tables are shown in the plan but never staged.
   */
  async inboxUpload(auth: AuthContext, file: UploadedFile | undefined, dry: boolean): Promise<Record<string, unknown>> {
    await this.access.requireModuleView(auth, 'templates');
    if (!file) throw problems.validation([{ path: '/file', code: 'required', message: 'An .xlsx file is required.' }]);
    const cfg = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT imports_inbox_json() AS j`);
    const j = cfg[0]!.j as { enabled: boolean; min_score: number; max_file_mb: number; max_tables: number; max_rows: number; rules: InboxRule[] };
    if (file.size > j.max_file_mb * 1024 * 1024) {
      throw new ProblemException(413, 'validation_failed', {
        detail: `The file is larger than ${j.max_file_mb} MB.`,
        extra: { reason: 'file_too_large' },
      });
    }
    const read = readFreeLayout(file.originalname, file.buffer, { maxTables: j.max_tables, maxRows: j.max_rows, headerLookAhead: 3, maxGapRows: 2 });
    if (!read.ok) throw problems.validation([{ path: '/file', code: 'invalid', message: read.detail }]);
    const tables = read.sheets.flatMap((s) => s.tables);
    const plan = classifyInbox(file.originalname, tables, j.rules, { min_score: j.min_score, max_tables: j.max_tables, max_rows: j.max_rows }, j.enabled);
    if (dry) return { ...plan, stored: null, audit: null };
    if (!j.enabled) {
      throw problems.validation([{ path: '/file', code: 'invalid', message: 'The file inbox is off. Turn it on in Settings > Imports first.' }]);
    }
    const batch = `inbox/${file.originalname}`.slice(0, 80);
    const stored: { kind: string; staged: number; already_known: number; already_waiting: number; skipped: number }[] = [];
    let names = 0;
    for (const t of plan.tables) {
      if (!t.staged || !t.kind || !t.names.length) continue;
      const values = t.names.map((v) => ({ value: v, source: `${t.sheet} · table ${t.header_row}`.slice(0, 200) }));
      const agg = { kind: t.kind, staged: 0, already_known: 0, already_waiting: 0, skipped: 0 };
      for (let i = 0; i < values.length; i += 500) {
        const r = await this.call<Record<string, unknown>>(Prisma.sql`
          SELECT intake_stage(${t.kind}::text, ${JSON.stringify(values.slice(i, i + 500))}::jsonb, ${batch}::text) AS r`);
        agg.staged += (r.staged as number) ?? 0;
        agg.already_known += (r.already_known as number) ?? 0;
        agg.already_waiting += (r.already_waiting as number) ?? 0;
        agg.skipped += (r.skipped as number) ?? 0;
      }
      names += agg.staged;
      stored.push(agg);
    }
    const audit = names > 0 ? `inbox stored ${names} names from file ${file.originalname}` : null;
    if (audit) {
      await this.db.tx.$executeRaw`SELECT log_audit_write('inbox_stored', 'import', ${file.originalname.slice(0, 120)}::text, NULL,
        ${JSON.stringify({ names, file: file.originalname, batch })}::jsonb, ${audit}::text)`;
    }
    return { ...plan, stored, audit };
  }
}
