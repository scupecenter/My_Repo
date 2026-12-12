import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { DbService } from '../db/db.service';

const columnSchema = z.object({ code: z.string().min(1).max(80), width: z.number().int().min(40).max(600) }).strict();
const layoutSchema = z.object({
  columns: z.array(columnSchema).max(400).default([]),
  print_columns: z.array(columnSchema).max(400).nullable().optional(),
}).strict();

export interface ReportLayoutColumn { code: string; width: number }
export interface ReportLayout { columns: ReportLayoutColumn[]; print_columns: ReportLayoutColumn[] | null }

/**
 * R1-4 (migration 10101, items #828, #842): the caller's saved layout for a report.
 * One row per user and report key (`view:<screen>:<id>`, `src_<register>`, `pack:<name>`, `pmo_<family>`).
 * The column order is the array order (no drag-and-drop; the panel orders with buttons), widths are 40..600, and
 * `print_columns` is the separate print/A4 layout (null means print like the screen). The database checks the shape
 * again, so a stale client cannot store a bad layout.
 */
@Injectable()
export class ReportLayoutService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /exports/layouts/:report_key */
  async get(auth: AuthContext, reportKey: string): Promise<{ layout: ReportLayout | null }> {
    await this.access.requireModuleView(auth, 'reports');
    const r = await this.db.tx.$queryRaw<{ j: ReportLayout | null }[]>(Prisma.sql`SELECT report_layout_get(${this.key(reportKey)}::text) AS j`);
    return { layout: r[0]?.j ?? null };
  }

  /** PUT /exports/layouts/:report_key */
  async save(auth: AuthContext, reportKey: string, raw: unknown): Promise<{ layout: ReportLayout }> {
    await this.access.requireModuleView(auth, 'reports');
    const key = this.key(reportKey);
    const layout = parse(layoutSchema, raw);
    await this.db.tx.$executeRaw`SAVEPOINT report_layout_save`;
    try {
      const r = await this.db.tx.$queryRaw<{ j: ReportLayout }[]>(Prisma.sql`SELECT report_layout_save(${key}::text, ${JSON.stringify(layout)}::jsonb) AS j`);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT report_layout_save`;
      return { layout: r[0]!.j };
    } catch (e) {
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT report_layout_save`;
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
  }

  /** DELETE /exports/layouts/:report_key */
  async remove(auth: AuthContext, reportKey: string): Promise<{ layout: null }> {
    await this.access.requireModuleView(auth, 'reports');
    await this.db.tx.$executeRaw(Prisma.sql`SELECT report_layout_delete(${this.key(reportKey)}::text)`);
    return { layout: null };
  }

  private key(reportKey: string): string {
    if (!/^[a-z0-9_]{1,40}[:_][a-zA-Z0-9_:./-]{1,200}$/.test(reportKey)) {
      throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/report_key', code: 'invalid', message: 'A report key, such as view:<screen>:<id> or src_<register>.' }] });
    }
    return reportKey;
  }
}
