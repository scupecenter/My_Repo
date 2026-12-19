import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { DbDoorService } from "../platform/db-door";

/**
 * Report layout designer as a settings panel (C1-5, migration 10280). ADR 0016 section 7 rejects a drag-and-drop
 * designer; this is the replacement: elements are placed by numbered grid rows and columns, moved with up/down
 * buttons and edited as a settings list. The database validates every element (kind, grid, spans, z-index, sizes)
 * and versions every save; a shared default is written only by a System Admin.
 */
const elementSchema = z.object({
  kind: z.enum(['text', 'image', 'table', 'chart', 'header', 'logo', 'footer']),
  grid_row: z.number().int().min(1).max(100).optional(),
  grid_col: z.number().int().min(1).max(12).optional(),
  col_span: z.number().int().min(1).max(12).optional(),
  row_span: z.number().int().min(1).max(12).optional(),
  z_index: z.number().int().min(0).max(100).optional(),
  text: z.string().max(4000).optional(),
  src: z.string().max(500).optional(),
  source: z.string().max(120).optional(),
}).strict();

const printLayoutSchema = z.object({
  page: z.enum(['A4', 'A3', 'Letter']).optional(),
  orientation: z.enum(['portrait', 'landscape']).optional(),
  margins_mm: z.number().int().min(0).max(50).optional(),
}).strict();

const saveSchema = z.object({
  elements: z.array(elementSchema).max(200),
  print_layout: printLayoutSchema.optional(),
  shared: z.boolean().optional(),
}).strict();

const settingsSchema = z.object({
  enabled: z.boolean(),
  enabled_roles: z.array(z.string().trim().min(1).max(80)).max(100),
  default_template: z.string().trim().min(1).max(80).optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface ReportDesign {
  id: string;
  report_key: string;
  version: number;
  elements: unknown[];
  print_layout: Record<string, unknown>;
  shared: boolean;
  updated_at: string | null;
}

@Injectable()
export class ReportDesignerService {
  constructor(private readonly door: DbDoorService) {}

  /** GET /reports/designer/:reportKey: the shared default, the caller's own design and the designer settings. */
  async get(reportKey: string): Promise<Record<string, unknown>> {
    const key = parse(z.string().trim().min(1).max(120), reportKey);
    return this.one(Prisma.sql`SELECT report_layout_designs_json(${key}::text) AS j`);
  }

  /** PUT /reports/designer/:reportKey: save the caller's own design, or the shared default (System Admin only). */
  async save(reportKey: string, raw: unknown): Promise<ReportDesign> {
    const key = parse(z.string().trim().min(1).max(120), reportKey);
    const b = parse(saveSchema, raw);
    const rows = await this.call<ReportDesign>(Prisma.sql`SELECT report_layout_design_save(${key}::text, ${JSON.stringify(b.elements)}::jsonb, ${JSON.stringify(b.print_layout ?? {})}::jsonb, ${b.shared ?? false}::boolean) AS j`);
    return rows;
  }

  /** DELETE /reports/designer/:reportKey: delete the caller's own design, or the shared default (System Admin only). */
  async remove(reportKey: string, shared: boolean): Promise<Record<string, unknown>> {
    const key = parse(z.string().trim().min(1).max(120), reportKey);
    return this.one(Prisma.sql`SELECT report_layout_design_delete(${key}::text, ${shared}::boolean) AS j`);
  }

  /** GET /reports/designer-settings: the designer switch, roles, default template and templates. */
  async settings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT reports_designer_json() AS j`);
  }

  /** PUT /reports/designer-settings: the System Admin switch (reason, If-Match, audited). */
  async setSettings(ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(settingsSchema, raw);
    return this.one(Prisma.sql`SELECT admin_set_reports_designer(${b.enabled}::boolean, ${JSON.stringify(b.enabled_roles)}::jsonb, ${b.default_template ?? null}::text, ${b.reason}::text, ${version}::int) AS j`);
  }

  private async one(sql: Prisma.Sql): Promise<Record<string, unknown>> {
    const rows = await this.call<Record<string, unknown>>(sql);
    return rows;
  }

  private async call<T>(sql: Prisma.Sql): Promise<T> {
    await this.door.execute`SAVEPOINT report_designer_call`;
    try {
      const rows = await this.door.queryRows<{ j: T }[]>(sql);
      await this.door.execute`RELEASE SAVEPOINT report_designer_call`;
      return (rows[0] as { j: T }).j;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.door.execute`ROLLBACK TO SAVEPOINT report_designer_call`;
      throw p;
    }
  }
}
