import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { parse, uuidSchema } from '../common/zod';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { parseFormula, validateFormulaAst, evaluateFormula, type FormulaAst, type FormulaColumn } from './formula';

const fieldSchema = z.object({
  id: z.string().uuid(),
  report_id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  code: z.string(),
  formula: z.string(),
  formula_ast: z.custom<FormulaAst>(),
  output_type: z.enum(['number', 'text', 'date', 'boolean']),
  format: z.string().nullable(),
  position: z.number(),
  row_version: z.number(),
});

export type CalculatedField = z.infer<typeof fieldSchema>;

const listSchema = z.array(fieldSchema);

const saveBody = z.object({
  id: z.string().uuid().optional(),
  report_id: z.string().uuid(),
  name: z.string().min(1).max(80),
  slug: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
  formula: z.string().min(1).max(2000),
  output_type: z.enum(['number', 'text', 'date', 'boolean']),
  format: z.string().max(40).optional(),
  position: z.number().int().min(0).optional(),
  row_version: z.number().int().min(1).optional(),
  reason: z.string().min(1),
  /** The columns the editor knows, with their types when known, for the static type check. */
  columns: z.array(z.object({ code: z.string(), type: z.enum(['number', 'text', 'date', 'boolean']).optional() })).optional(),
});

const validateBody = z.object({
  report_id: z.string().uuid(),
  formula: z.string().min(1).max(2000),
  self_slug: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/).optional(),
  columns: z.array(z.object({ code: z.string(), type: z.enum(['number', 'text', 'date', 'boolean']).optional() })).optional(),
});

const previewBody = z.object({
  report_id: z.string().uuid(),
  formula: z.string().min(1).max(2000),
  self_slug: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/).optional(),
  columns: z.array(z.object({ code: z.string(), type: z.enum(['number', 'text', 'date', 'boolean']).optional() })).optional(),
  /** Sample rows (column code -> value) to preview the formula against. */
  rows: z.array(z.record(z.unknown())).max(10),
});

/**
 * C1-3 (migration 10262): free calculated fields in reports. The database decides: who reads a
 * field, who may edit one (reports.edit), whether a formula is valid (columns, types, cycles,
 * caps, no metric: refs). The API parses the formula text, runs the static type check where the
 * column types are known, and evaluates previews; the export engine evaluates the stored fields
 * per row with the same rules.
 */
@Injectable()
export class CalculatedFieldsService {
  constructor(private readonly db: DbService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private reportId(value: unknown): string {
    if (typeof value !== 'string' || !uuidSchema.safeParse(value).success) {
      throw problems.validation([{ path: '/report_id', code: 'invalid', message: 'report_id is a uuid.' }]);
    }
    return value;
  }

  /** The fields of a report, with their definitions (shown on drill-down), in position order. */
  async list(reportId: string): Promise<CalculatedField[]> {
    const id = this.reportId(reportId);
    const fields = await this.run<CalculatedField[] | null>(Prisma.sql`SELECT public.report_calculated_fields_json(${id}::uuid) AS r`);
    return parse(listSchema, fields ?? []);
  }

  /** The columns of a report for running and exporting: its own columns plus the calculated fields. */
  async runColumns(reportId: string): Promise<{ screen_key: string | null; columns: string[]; calculated_fields: CalculatedField[] } | null> {
    const id = this.reportId(reportId);
    return this.run<{ screen_key: string | null; columns: string[]; calculated_fields: CalculatedField[] } | null>(
      Prisma.sql`SELECT public.report_run_columns(${id}::uuid) AS r`);
  }

  /**
   * Validates a formula against a report before saving: the database check (columns the caller
   * may read, known calculated fields, no cycles, no metric: refs) plus the static type check
   * where the column types are known. Returns { valid, errors[] }.
   */
  async validate(body: unknown): Promise<{ valid: boolean; errors: string[] }> {
    const input = parse(validateBody, body);
    const parsed = parseFormula(input.formula);
    if (!parsed.ast) return { valid: false, errors: parsed.errors };
    const fields = await this.list(input.report_id);
    const columns = await this.visibleColumns(input.report_id, input.columns);
    const checked = validateFormulaAst(parsed.ast, columns, fields.map((f) => f.slug), input.self_slug);
    if (!checked.valid) return checked;
    return this.run<{ valid: boolean; errors: string[] }>(
      Prisma.sql`SELECT public.report_formula_validate(${input.report_id}::uuid, ${JSON.stringify(parsed.ast)}::jsonb, ${input.self_slug ?? null}::text) AS r`);
  }

  /**
   * Previews a formula over sample rows the caller supplies (one row is enough to see the shape).
   * The preview runs in TypeScript, with the same rules as the database evaluator.
   */
  async preview(body: unknown): Promise<{ valid: boolean; errors: string[]; values: unknown[] }> {
    const input = parse(previewBody, body);
    const checked = await this.validate(input);
    if (!checked.valid) return { ...checked, values: [] };
    const parsed = parseFormula(input.formula);
    if (!parsed.ast) return { valid: false, errors: parsed.errors, values: [] };
    return { valid: true, errors: [], values: input.rows.map((row) => evaluateFormula(parsed.ast!, row)) };
  }

  /** Creates or edits a calculated field (reports.edit, reason, If-Match on row_version). */
  async save(body: unknown): Promise<CalculatedField> {
    const input = parse(saveBody, body);
    const parsed = parseFormula(input.formula);
    if (!parsed.ast) {
      throw problems.validation([{ path: '/formula', code: 'invalid', message: parsed.errors[0] }]);
    }
    const fields = await this.list(input.report_id);
    const columns = await this.visibleColumns(input.report_id, input.columns);
    const checked = validateFormulaAst(parsed.ast, columns, fields.map((f) => f.slug), input.slug);
    if (!checked.valid) {
      throw problems.validation(checked.errors.map((message) => ({ path: '/formula', code: 'invalid', message })));
    }
    const saved = await this.run<CalculatedField>(Prisma.sql`SELECT public.report_calculated_field_save(${input.id ?? null}::uuid,
      ${input.report_id}::uuid, ${input.name}::text, ${input.slug}::text, ${input.formula}::text,
      ${JSON.stringify(parsed.ast)}::jsonb, ${input.output_type}::text, ${input.format ?? null}::text,
      ${input.position ?? 0}::integer, ${input.row_version ?? null}::integer, ${input.reason}::text) AS r`);
    return parse(fieldSchema, saved);
  }

  /** Deletes a calculated field (reports.edit, reason, audited). */
  async remove(id: string, body: unknown): Promise<{ id: string; deleted: boolean }> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    const input = parse(z.object({ reason: z.string().min(1) }), body);
    return this.run<{ id: string; deleted: boolean }>(
      Prisma.sql`SELECT public.report_calculated_field_delete(${id}::uuid, ${input.reason}::text) AS r`);
  }

  /**
   * The columns the caller may read on a report, with the types the editor knows. The database
   * list is the authority for which codes exist; the editor's types only sharpen the static check.
   */
  private async visibleColumns(reportId: string, supplied?: FormulaColumn[]): Promise<FormulaColumn[]> {
    const suppliedByCode = new Map((supplied ?? []).map((c) => [c.code, c.type]));
    try {
      const codes = await this.run<string[] | null>(Prisma.sql`SELECT public.report_visible_columns(${reportId}::uuid) AS r`);
      return (codes ?? []).map((code) => ({ code, type: suppliedByCode.get(code) }));
    } catch {
      return (supplied ?? []).map((c) => ({ code: c.code, type: c.type }));
    }
  }
}
