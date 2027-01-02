import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';
import type { TemplateDef } from '../template-engine/template-engine';

const KEY = z.string().regex(/^[a-z][a-z0-9_-]{0,80}$/);
const saveSchema = z.object({
  register_key: KEY,
  name: z.string().trim().min(1).max(60),
  record_type: KEY.nullable().optional(),
  data: z.record(z.string().max(100), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(200)).max(100), z.null()])).refine((d) => Object.keys(d).length <= 200, 'At most 200 values.'),
}).strict();

export interface RecordTemplateDto { id: string; register_key: string; name: string; record_type: string | null; data: Record<string, unknown>; created_at: string; template_def?: TemplateDef }

/** One template/form engine (10900): a personal record template in the shared model; its values stay plain form fill. */
const withTemplateDef = (t: RecordTemplateDto): RecordTemplateDto => ({
  ...t,
  template_def: {
    kind: 'record_template', code: t.id, name_en: t.name, name_ar: '', enabled: true,
    fields: Object.keys(t.data ?? {}).map((key) => ({ key, label_en: key, label_ar: '', type: 'text' as const, required: false, options: [] })),
  },
});
export interface RecordTemplateDto { id: string; register_key: string; name: string; record_type: string | null; data: Record<string, unknown>; created_at: string; is_default?: boolean; default_record_type?: string | null; use_count?: number; was_default?: boolean; suggested_alternative?: RecordTemplateDto | null; no_alternative?: boolean }
export interface ProjectRecordDefaultDto { register_key: string; record_type: string | null; data: Record<string, unknown>; set_by: string | null; updated_at: string }
/** Migration 10501 (C5-3): a portfolio default, inherited by projects; scope is the record type it covers, or the whole register. */
export interface PortfolioRecordDefaultDto extends ProjectRecordDefaultDto { scope: 'register' | 'record_type'; inherited: true }
/** Migration 10501 (C5-3): one level of the inheritance chain, most specific first. */
export interface ResolvedDefaultEntry { source: 'user_type' | 'user_register' | 'project' | 'portfolio'; template_id: string | null; name: string | null; record_type: string | null; data: Record<string, unknown>; scope?: 'register' | 'record_type'; inherited?: boolean }
export interface ResolvedRecordDefaultDto { register_key: string; record_type: string | null; precedence: string[]; chain: ResolvedDefaultEntry[]; resolved: ResolvedDefaultEntry | null }

/**
 * Personal record templates (improvement list item 8, migration 0741). The database returns only the caller's own. A template only fills a form: the normal create
 * checks every right, field rule and value, so using one widens nothing. Hidden, never deleted.
 */
@Injectable()
export class RecordTemplatesService extends DoorService {
  constructor(db: DbService) {
    super(db);
  }


  async list(q: Record<string, unknown>): Promise<{ items: RecordTemplateDto[] }> {
    const key = parse(KEY, oneParam(q, 'register_key'));
    return { items: (await this.run<RecordTemplateDto[]>(Prisma.sql`SELECT record_tpl_list(${key}::text) AS r`)).map(withTemplateDef) };
  }

  async save(body: unknown): Promise<RecordTemplateDto> {
    const b = parse(saveSchema, body);
    return withTemplateDef(await this.run(Prisma.sql`SELECT record_tpl_save(${b.register_key}::text, ${b.name}::text, ${b.record_type ?? null}::text, ${JSON.stringify(b.data)}::jsonb) AS r`));
  }

  /** Migration 10501 (C5-3): hiding a default also answers a suggested alternative for the same scope (same type first, then most used, then newest), or no_alternative. */
  archive(id: string): Promise<RecordTemplateDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.run(Prisma.sql`SELECT record_tpl_archive(${id}::uuid) AS r`);
  }

  /**
   * Migration 10031 (M5-3), scoped by migration 10501 (C5-3): mark one of the caller's own
   * templates as a default. No record_type in the body: the scope is the template's own
   * record type (none = register-wide). record_type given (a type, or null): that scope.
   * One active default per person, register and scope. Someone else's template answers 404.
   */
  setDefault(id: string, body?: unknown): Promise<RecordTemplateDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(z.object({ record_type: KEY.nullable().optional() }).strict(), body ?? {});
    const hasScope = body !== undefined && body !== null && typeof body === 'object' && 'record_type' in (body as Record<string, unknown>);
    return this.run(Prisma.sql`SELECT record_tpl_set_default(${id}::uuid, ${b.record_type ?? null}::text, ${hasScope}::boolean) AS r`);
  }

  /** Migration 10031 (M5-3), scoped by 10501 (C5-3): clear the caller's default of one scope (no record_type = the register-wide default; a no-op when none is set). */
  clearDefault(body: unknown): Promise<{ register_key: string; record_type: string | null; is_default: boolean; template_id: string | null }> {
    const b = parse(z.object({ register_key: KEY, record_type: KEY.nullable().optional() }).strict(), body);
    const hasScope = typeof body === 'object' && body !== null && 'record_type' in (body as Record<string, unknown>);
    return this.run(Prisma.sql`SELECT record_tpl_clear_default(${b.register_key}::text, ${b.record_type ?? null}::text, ${hasScope}::boolean) AS r`);
  }

  /** Migration 10501 (C5-3): the resolved default and the whole inheritance chain (user type > user register > project > portfolio), most specific first. */
  resolvedDefault(q: Record<string, unknown>): Promise<ResolvedRecordDefaultDto> {
    const key = parse(KEY, oneParam(q, 'register_key'));
    const type = parse(KEY.nullable().optional(), oneParam(q, 'record_type') ?? undefined);
    return this.run(Prisma.sql`SELECT record_tpl_resolved_default(${key}::text, ${type ?? null}::text) AS r`);
  }

  /** Migration 10501 (C5-3): report that a default filled a form; counts the use (suggestion ranking) and audits the source level. */
  markApplied(body: unknown): Promise<{ register_key: string; record_type: string | null; source: string; template_id: string | null; use_count: number | null }> {
    const b = parse(z.object({
      register_key: KEY, record_type: KEY.nullable().optional(),
      source: z.enum(['explicit_template', 'user_type', 'user_register', 'project', 'portfolio']),
      template_id: uuidSchema.nullable().optional(),
    }).strict(), body);
    return this.run(Prisma.sql`SELECT record_tpl_mark_applied(${b.register_key}::text, ${b.record_type ?? null}::text, ${b.source}::text, ${b.template_id ?? null}::uuid) AS r`);
  }

  /** Migration 10031 (M5-3): the program-level default of a register, if one is set. */
  projectDefault(q: Record<string, unknown>): Promise<ProjectRecordDefaultDto | null> {
    const key = parse(KEY, oneParam(q, 'register_key'));
    return this.run(Prisma.sql`SELECT project_record_default_json(${key}::text) AS r`);
  }

  /** Migration 10031 (M5-3): set (or replace) the program-level default of a register. System Admin only; the function checks the right and the reason. */
  setProjectDefault(body: unknown): Promise<ProjectRecordDefaultDto> {
    const b = parse(saveSchema.extend({ reason: z.string().trim().min(3) }).omit({ name: true }).strict(), body);
    return this.run(Prisma.sql`SELECT admin_set_project_record_default(${b.register_key}::text, ${b.record_type ?? null}::text, ${JSON.stringify(b.data)}::jsonb, ${b.reason}::text) AS r`);
  }

  /** Migration 10031 (M5-3): clear the program-level default of a register. System Admin only. */
  clearProjectDefault(body: unknown): Promise<{ register_key: string; data: null }> {
    const b = parse(z.object({ register_key: KEY, reason: z.string().trim().min(3) }).strict(), body);
    return this.run(Prisma.sql`SELECT admin_clear_project_record_default(${b.register_key}::text, ${b.reason}::text) AS r`);
  }

  /** Migration 10501 (C5-3): the portfolio default that applies to a register and type (type scope first, then register-wide), inherited by projects. */
  portfolioDefault(q: Record<string, unknown>): Promise<PortfolioRecordDefaultDto | null> {
    const key = parse(KEY, oneParam(q, 'register_key'));
    const type = parse(KEY.nullable().optional(), oneParam(q, 'record_type') ?? undefined);
    return this.run(Prisma.sql`SELECT portfolio_record_default_json(${key}::text, ${type ?? null}::text) AS r`);
  }

  /** Migration 10501 (C5-3): every portfolio default of a register, both scopes. */
  portfolioDefaults(q: Record<string, unknown>): Promise<{ items: PortfolioRecordDefaultDto[] }> {
    const key = parse(KEY, oneParam(q, 'register_key'));
    return this.run<PortfolioRecordDefaultDto[]>(Prisma.sql`SELECT portfolio_record_defaults_json(${key}::text) AS r`).then((items) => ({ items }));
  }

  /** Migration 10501 (C5-3): set (or replace) a portfolio default. System Admin, or an all-regions delegate of settings edit, with a reason; audited. */
  setPortfolioDefault(body: unknown): Promise<PortfolioRecordDefaultDto> {
    const b = parse(saveSchema.extend({ reason: z.string().trim().min(3) }).omit({ name: true }).strict(), body);
    return this.run(Prisma.sql`SELECT admin_set_portfolio_record_default(${b.register_key}::text, ${b.record_type ?? null}::text, ${JSON.stringify(b.data)}::jsonb, ${b.reason}::text) AS r`);
  }

  /** Migration 10501 (C5-3): clear a portfolio default of one scope. System Admin only; audited. */
  clearPortfolioDefault(body: unknown): Promise<{ register_key: string; record_type: string | null; data: null }> {
    const b = parse(z.object({ register_key: KEY, record_type: KEY.nullable().optional(), reason: z.string().trim().min(3) }).strict(), body);
    return this.run(Prisma.sql`SELECT admin_clear_portfolio_record_default(${b.register_key}::text, ${b.record_type ?? null}::text, ${b.reason}::text) AS r`);
  }
}
