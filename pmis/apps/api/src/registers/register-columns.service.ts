import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { ListCataloguesService } from './list-catalogues.service';
import { columnToFieldDef } from '../template-engine/template-engine';

type Json = Record<string, unknown>;

const COLUMN_TYPES = [
  'text', 'long_text', 'number', 'currency', 'percentage', 'date', 'datetime', 'yes_no', 'list', 'multi_list', 'user', 'multi_user', 'site', 'multi_site',
  'external_party', 'warehouse_item', 'email', 'phone', 'link', 'document', 'computed', 'auto_number', 'scan', 'child_list',
] as const;

// An auto-number column (0955): prefix, zero padding, yearly restart and the first number; the database checks them again.
const autoNumber = z.object({ prefix: z.string().max(12).regex(/^[A-Za-z0-9_./-]*$/).optional(), pad: z.number().int().min(1).max(10).optional(), yearly: z.boolean().optional(), start: z.number().int().min(1).max(999999999).optional() }).strict();
const reason = z.string().trim().min(3).max(1000);
const label = z.string().trim().min(1).max(200);
const code = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);
type ExprNode = { field: string } | { const: number | string } | { date: string } | { link: { field: string; source: string } }
  | { op: 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max' | 'round' | 'abs' | 'days_between' | 'date_part' | 'len' | 'length' | 'add_days' | 'date_add' | 'date_diff' | 'concat' | 'lower' | 'upper' | 'trim' | 'left' | 'right' | 'substr' | 'today' | 'year' | 'month' | 'day' | 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le' | 'and' | 'or' | 'not' | 'if'; args: ExprNode[]; digits?: number; part?: 'year' | 'month' | 'day' | 'dow'; as?: 'number' | 'text' | 'date' | 'bool' };
const exprNode: z.ZodType<ExprNode> = z.lazy(() => z.union([
  z.object({ field: code }).strict(),
  z.object({ const: z.union([z.number().finite(), z.string().max(200)]) }).strict(),
  z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
  z.object({ link: z.object({ field: z.string().min(1), source: z.string().min(1) }).strict() }).strict(),
  z.object({ op: z.enum(['add', 'sub', 'mul', 'div', 'min', 'max', 'round', 'abs', 'days_between', 'date_part', 'len', 'length', 'add_days', 'date_add', 'date_diff', 'concat', 'lower', 'upper', 'trim', 'left', 'right', 'substr', 'today', 'year', 'month', 'day', 'eq', 'ne', 'gt', 'ge', 'lt', 'le', 'and', 'or', 'not', 'if']), args: z.array(exprNode).min(0).max(8), digits: z.number().int().min(0).max(6).optional(), part: z.enum(['year', 'month', 'day', 'dow']).optional(), as: z.enum(['number', 'text', 'date', 'bool']).optional() }).strict(),
]));
// The two-column form of 0095 or an expression tree (0954); the database checks depth, size and the columns.
const formula = z.union([
  z.object({ op: z.enum(['sum', 'diff', 'product', 'ratio', 'days_between']), a: code, b: code }).strict(),
  z.object({ expr: exprNode }).strict(),
]);
const newList = z.object({
  code: z.string().regex(/^[A-Z][A-Za-z0-9]{1,40}$/).optional(), name_en: z.string().trim().min(2).max(200), name_ar: label.nullable().optional(),
  values: z.array(z.object({ label_en: label, label_ar: label.nullable().optional() }).strict()).min(1).max(200),
}).strict();
const visibility = { in_list: z.boolean().optional(), in_filter: z.boolean().optional(), in_template: z.boolean().optional(), in_export: z.boolean().optional() };
const fieldBase = {
  label_en: label.optional(), label_ar: label.nullable().optional(), required: z.boolean().optional(), section: z.string().trim().min(1).max(120).nullable().optional(),
  sort_order: z.number().int().min(0).max(100000).optional(), list_catalogue: z.string().min(1).max(60).nullable().optional(), formula: formula.optional(), auto_number: autoNumber.optional(), currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(), ...visibility,
  columns: z.array(z.record(z.string(), z.unknown())).min(1).max(30).optional(),
  import_aliases: z.array(label).max(20).optional(),
};
const createBody = z.object({ ...fieldBase, label_en: label, code, field_type: z.enum(COLUMN_TYPES), new_list: newList.optional(), reason }).strict();
const patchBody = z.object({ field_type: z.enum(COLUMN_TYPES).optional(), is_active: z.boolean().optional(), new_list: newList.optional(), confirm_conversion: z.boolean().optional(), reason, ...fieldBase }).strict();
const defaultBody = z.object({ value: z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(200)).max(200), z.null()]), reason }).strict();
const showIfRule = z.object({
  when: z.array(z.object({ field: code, op: z.enum(['eq', 'ne', 'in', 'filled', 'empty']), value: z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.union([z.string().max(200), z.number()])).max(50)]).optional() }).strict()).max(10).optional(),
  states: z.array(z.enum(['new', 'entry', 'in_review', 'in_approval', 'approved', 'voided'])).min(1).optional(),
  roles: z.array(z.string().min(1).max(100)).min(1).max(30).optional(),
}).strict();
const showIfBody = z.object({ rule: showIfRule.nullable(), reason }).strict();
const prefillBody = z.object({ enabled: z.boolean(), reason }).strict();
const warnDuplicatesBody = z.object({ enabled: z.boolean(), reason }).strict();
const deleteBody = z.object({ reason }).strict();
const orderBody = z.object({ codes: z.array(code).min(1).max(500), reason }).strict();
const sectionCreate = z.object({ name_en: label, name_ar: label.nullable().optional(), sort_order: z.number().int().min(0).max(100000).optional(), reason }).strict();
const sectionPatch = z.object({ name_en: label.optional(), name_ar: label.nullable().optional(), sort_order: z.number().int().min(0).max(100000).optional(), reason }).strict();
const stateBody = z.object({ enabled: z.boolean().optional(), locked: z.boolean().optional(), reason }).strict().refine((b) => b.enabled !== undefined || b.locked !== undefined, 'Say what to change: enabled, locked or both.');
const renameBody = z.object({ name_en: label.optional(), name_ar: label.nullable().optional(), reason }).strict();

const slug = (s: string, max: number): string => s.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('').slice(0, max);

/**
 * Migration 0095: the admin manages the columns, sections and names of every register. Every write is a definer door (admin_reg_*) that checks the System Admin or the
 * delegate of `fields.edit` for all regions, the reason, the ETag, the protected columns and the audit. The API adds the step-up (a delete, a deactivation and a type
 * change), the creation of a new list in the same step and the translation of the database refusals.
 */
@Injectable()
export class RegisterColumnsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService, private readonly lists: ListCataloguesService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT reg_cols`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT reg_cols`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT reg_cols`;
      throw p;
    }
  }

  private optionalVersion(ifMatch: string | undefined): number | null {
    return ifMatch === undefined || ifMatch.trim() === '' ? null : parseIfMatch(ifMatch);
  }

  async screen(key: string): Promise<Json> {
    await this.access.requireAdmin('fields', 'edit');
    const screen = await this.door(Prisma.sql`SELECT reg_fields_admin_json(${key}::text) AS r`);
    // One template/form engine (10900): every column also reads in the shared field-def model (additive).
    for (const listKey of ['fields', 'columns']) {
      const list = screen[listKey];
      if (!Array.isArray(list)) continue;
      screen[listKey] = list.map((col) => {
        if (!col || typeof col !== 'object') return col;
        const c = col as Record<string, unknown>;
        const typeWord = String(c['field_type'] ?? c['type'] ?? c['data_type'] ?? 'text');
        return {
          ...c,
          field_def: columnToFieldDef({
            code: String(c['code'] ?? c['key'] ?? ''),
            label_en: String(c['label_en'] ?? c['title_en'] ?? c['label'] ?? c['code'] ?? ''),
            label_ar: String(c['label_ar'] ?? c['title_ar'] ?? ''),
            type: typeWord === 'long_text' ? 'longtext' : typeWord === 'currency' ? 'money' : typeWord === 'percentage' ? 'percent'
              : typeWord === 'yes_no' ? 'yesno' : typeWord === 'list' ? 'choice' : typeWord === 'multi_list' ? 'multi_choice' : typeWord,
            required: c['required'] === true || c['is_required'] === true,
            options: Array.isArray(c['options']) ? (c['options'] as string[]) : [],
            hidden: c['hidden'] === true || c['is_hidden'] === true,
            personal: c['personal'] === true || c['is_personal'] === true,
          }),
        };
      });
    }
    return screen;
  }

  /** The list of the new column: an existing catalogue, or a new one with its values (created in the same transaction). */
  private async resolveList(b: { list_catalogue?: string | null; new_list?: z.infer<typeof newList> }, why: string): Promise<string | null | undefined> {
    if (!b.new_list) return b.list_catalogue;
    const nl = b.new_list;
    const lcode = nl.code ?? (slug(nl.name_en, 38) || 'List') + Math.random().toString(36).slice(2, 5).toUpperCase();
    const c = /^[A-Z]/.test(lcode) ? lcode : `L${lcode}`;
    await this.lists.create({ code: c, name_en: nl.name_en, name_ar: nl.name_ar ?? undefined, reason: why });
    const seen = new Set<string>();
    for (const [i, v] of nl.values.entries()) {
      let vc = slug(v.label_en, 40) || `V${i + 1}`;
      while (seen.has(vc.toLowerCase())) vc = `${vc}${i + 1}`;
      seen.add(vc.toLowerCase());
      await this.lists.addValue(c, { code: vc, label_en: v.label_en, label_ar: v.label_ar ?? undefined, sort_order: (i + 1) * 10, reason: why });
    }
    return c;
  }

  async impact(key: string, field: string, q: { field_type?: string; list_catalogue?: string; required?: string }): Promise<Json> {
    await this.access.requireAdmin('fields', 'edit');
    if (q.field_type !== undefined && !(COLUMN_TYPES as readonly string[]).includes(q.field_type)) throw problems.validation([{ path: '/field_type', code: 'invalid', message: 'Not a column type.' }]);
    const patch: Json = {};
    if (q.field_type !== undefined) patch.field_type = q.field_type;
    if (q.list_catalogue !== undefined) patch.list_catalogue = q.list_catalogue;
    if (q.required !== undefined) patch.required = q.required === 'true';
    return this.door(Prisma.sql`SELECT admin_reg_field_impact(${key}::text, ${field}::text, ${JSON.stringify(patch)}::jsonb) AS r`);
  }

  async create(key: string, raw: unknown): Promise<Json> {
    const b = parse(createBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    const { code: c, reason: why, ...rest } = b;
    const catalogue = await this.resolveList(b, why);
    const patch: Json = { ...rest };
    delete patch.new_list;
    if (catalogue !== undefined) patch.list_catalogue = catalogue;
    return this.door(Prisma.sql`SELECT admin_reg_field_save(${key}::text, ${c}::text, true, ${JSON.stringify(patch)}::jsonb, ${why}::text, NULL::int, false) AS r`);
  }

  /** A type change, a change of list, a deactivation and a reactivation need a fresh step-up; the database decides the rest (protected columns, conversion). */
  async update(auth: AuthContext, key: string, field: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(patchBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    const version = this.optionalVersion(ifMatch);
    const { reason: why, confirm_conversion: confirm, ...rest } = b;
    if (b.field_type !== undefined || b.list_catalogue !== undefined || b.new_list !== undefined || b.is_active !== undefined) await this.stepUp.require(auth);
    const catalogue = await this.resolveList(b, why);
    const patch: Json = { ...rest };
    if (catalogue !== undefined) patch.list_catalogue = catalogue;
    return this.door(Prisma.sql`SELECT admin_reg_field_save(${key}::text, ${field}::text, false, ${JSON.stringify(patch)}::jsonb, ${why}::text, ${version}::int, ${confirm ?? false}::boolean) AS r`);
  }

  /** 0.15.103: the default value of a column (null clears it), prefilled on a new record by the form. */
  async setDefault(key: string, field: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(defaultBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_reg_field_default_set(${key}::text, ${field}::text, ${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${this.optionalVersion(ifMatch)}::int) AS r`);
  }

  /** 1002 (UX-4): the display-only show-if rule of a column (null clears it). The server never reads it for validation, rights, saving or export. */
  async setShowIf(key: string, field: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(showIfBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_reg_field_show_if_set(${key}::text, ${field}::text, ${JSON.stringify(b.rule)}::jsonb, ${b.reason}::text, ${this.optionalVersion(ifMatch)}::int) AS r`);
  }

  /** 0.15.731 (B3): the prefill_from_last flag of a column; the register form prefills the column from the latest record of the chosen site on a new record (never applied by the server). */
  async setPrefill(key: string, field: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(prefillBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_reg_field_prefill_set(${key}::text, ${field}::text, ${b.enabled}::boolean, ${b.reason}::text, ${this.optionalVersion(ifMatch)}::int) AS r`);
  }

  /** 8005 (C3-19): the warn_duplicates flag of a text column; the form and the record warn when another current record of the register holds the same value (warn only). */
  async setWarnDuplicates(key: string, field: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(warnDuplicatesBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_reg_field_warn_duplicates_set(${key}::text, ${field}::text, ${b.enabled}::boolean, ${b.reason}::text, ${this.optionalVersion(ifMatch)}::int) AS r`);
  }

  /** Hard delete when no record ever held a value; otherwise the column is deactivated with the reason (the answer says which). */
  async remove(auth: AuthContext, key: string, field: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(deleteBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    const version = this.optionalVersion(ifMatch);
    await this.stepUp.require(auth);
    return this.door(Prisma.sql`SELECT admin_reg_field_delete(${key}::text, ${field}::text, ${b.reason}::text, ${version}::int) AS r`);
  }

  async order(key: string, raw: unknown): Promise<Json> {
    const b = parse(orderBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_reg_fields_order(${key}::text, ${b.codes}::text[], ${b.reason}::text) AS r`);
  }

  async createSection(key: string, raw: unknown): Promise<Json> {
    const { reason: why, ...b } = parse(sectionCreate, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_reg_section_save(${key}::text, NULL::uuid, ${JSON.stringify(b)}::jsonb, ${why}::text, NULL::int) AS r`);
  }

  async updateSection(key: string, id: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound('The section does not exist in this register.');
    const { reason: why, ...b } = parse(sectionPatch, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_reg_section_save(${key}::text, ${id}::uuid, ${JSON.stringify(b)}::jsonb, ${why}::text, ${this.optionalVersion(ifMatch)}::int) AS r`);
  }

  async deleteSection(key: string, id: string, raw: unknown): Promise<Json> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound('The section does not exist in this register.');
    const b = parse(deleteBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_reg_section_delete(${key}::text, ${id}::uuid, ${b.reason}::text) AS r`);
  }

  async rename(key: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const { reason: why, ...b } = parse(renameBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_reg_definition_rename(${key}::text, ${JSON.stringify(b)}::jsonb, ${why}::text, ${this.optionalVersion(ifMatch)}::int) AS r`);
  }

  /** 0381: every register, disabled ones included, with its enabled and locked state (System Admin or a delegate of `fields.edit` for all regions). */
  async states(): Promise<Json> {
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT reg_state_json() AS r`);
  }

  /** 0381: enable or disable (hide, nothing deleted) and lock or unlock one register; a reason, the ETag and the audit are the database's. */
  async setState(key: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const { reason: why, enabled, locked } = parse(stateBody, raw);
    await this.access.requireAdmin('fields', 'edit');
    return this.door(Prisma.sql`SELECT admin_register_state(${key}::text, ${enabled ?? null}::boolean, ${locked ?? null}::boolean, ${why}::text, ${this.optionalVersion(ifMatch)}::int) AS r`);
  }
}
