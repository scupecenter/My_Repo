import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { joinSchema } from './report-join';
import { layoutShape } from './report-layout';
import { ReportsService } from './reports.service';

const optionsSchema = z.object({
  view: z.enum(['table', 'cards', 'grouped', 'chart']).optional(),
  region_id: z.number().int().min(1).max(99).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  group_by: z.enum(['state', 'region', 'record_type', 'site_code']).optional(),
  join: joinSchema.optional(),
  ...layoutShape,
}).strict();
const itemSchema = z.object({
  id: z.string().uuid().optional(),
  report_key: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(80),
  options: optionsSchema.default({}),
  shared: z.boolean().optional(),
}).strict();

/**
 * Saved report designs (Report Center R3, migration 1870). A design is the options of one ready report (display, period, grouping, calculated columns, colour rules),
 * Saved report designs (Report Center R3, migration 9426). A design is the options of one ready report (display, period, grouping, calculated columns, colour rules),
 * private or shared read-only. It holds no figures: opening it fills the options in and the run reads the register under the reader's own grants, regions and row
 * rules, so a shared design never widens what anyone sees. Only the owner changes or hides it.
 */
@Injectable()
export class ReportDesignsService {
  constructor(private readonly db: DbService, private readonly reports: ReportsService) {}

  async list(key?: string) {
    if (key !== undefined && !(await this.reports.defOf(key))) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT report_design_list(${key ?? null}::text) AS r`);
    return rows[0]!.r;
  }

  async save(raw: unknown) {
    const b = parse(itemSchema, raw);
    if (!(await this.reports.defOf(b.report_key))) throw problems.notFound();
    try {
      const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT report_design_save(${JSON.stringify(b)}::jsonb) AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async remove(id: string): Promise<void> {
    if (!z.string().uuid().safeParse(id).success) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT report_design_remove(${id}::uuid)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }
}
