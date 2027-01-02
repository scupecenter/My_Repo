import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { ReportsService } from './reports.service';
import { joinSchema } from './report-join';
import { calculatedFieldsSchema, reportLayoutSchema } from './report-advanced.rules';

const optionsSchema = z.object({
  view: z.enum(['table', 'cards', 'grouped', 'chart']).optional(),
  region_id: z.number().int().min(1).max(99).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  group_by: z.enum(['state', 'region', 'record_type', 'site_code']).optional(),
  join: joinSchema.optional(),
  // 11710: the visual-builder calculated fields and the one saved layout, so
  // opening a design prints and exports exactly as it was saved.
  calculated_fields: calculatedFieldsSchema.optional(),
  layout: reportLayoutSchema.optional(),
}).strict();
const fromViewSchema = z.object({
  view_id: z.string().uuid(), report_key: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(80).optional(), shared: z.boolean().optional(),
}).strict();
const itemSchema = z.object({
  id: z.string().uuid().optional(),
  report_key: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(80),
  options: optionsSchema.default({}),
  shared: z.boolean().optional(),
}).strict();

/**
 * Saved report designs (Report Center, migration 10810). A design is the options of one ready report (display, period, grouping and join),
 * private or shared read only. It holds no figures: opening it fills the options in and the run reads the register under the reader's own grants, regions and row
 * rules, so a shared design never widens what anyone sees. Only the owner changes or hides it.
 * Calculated fields (11710, visual builder only) and the saved layout are options too; colour rules are not.
 */
@Injectable()
export class ReportDesignsService {
  constructor(private readonly door: DbDoorService, private readonly reports: ReportsService) {}

  async list(key?: string) {
    // Built-in and enabled admin catalogue keys alike (11010).
    if (key !== undefined && !(await this.reports.resolveReportDef(key))) throw problems.notFound();
    const rows = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`SELECT report_design_list(${key ?? null}::text) AS r`);
    return rows[0]!.r;
  }

  async save(raw: unknown) {
    const b = parse(itemSchema, raw);
    if (!(await this.reports.resolveReportDef(b.report_key))) throw problems.notFound();
    try {
      const rows = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`SELECT report_design_save(${JSON.stringify(b)}::jsonb) AS r`);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** One click (10980): saved view -> saved design + run payload + template descriptor. */
  async fromView(raw: unknown) {
    const b = parse(fromViewSchema, raw);
    if (!(await this.reports.resolveReportDef(b.report_key))) throw problems.notFound();
    try {
      const rows = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`SELECT report_design_from_view(${b.view_id}::uuid, ${b.report_key}::text, ${b.name ?? null}::text, ${b.shared ?? false}::boolean) AS r`);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async remove(id: string): Promise<void> {
    if (!z.string().uuid().safeParse(id).success) throw problems.notFound();
    try {
      await this.door.execute(Prisma.sql`SELECT report_design_remove(${id}::uuid)`);
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
