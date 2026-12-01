import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import type { ExpiryPackResult, ExtraPack } from './expiry-pack.service';

/**
 * REN-1c (migration 1603): the Overdue tasks list as a file, run by the existing scheduled export (`pack: overdue`). The rule is the one the Sites screen and the `late` filter
 * already use: a task that is not approved, na, skipped or locked and whose due date is before today. Read as the caller (row-level security) and limited to the
 * regions where the caller may view Sites, the same rule as the Expiry list. No new right, table or setting.
 */
@Injectable()
export class OverduePackService implements ExtraPack {
  readonly file = 'GSDN_Overdue_Tasks';
  readonly part = 'overdue_tasks';
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async build(): Promise<ExpiryPackResult> {
    const regs = await this.access.regions('sites', 'view');
    const none = regs !== null && regs.length === 0;
    const vis = regs === null ? Prisma.sql`true` : Prisma.sql`t.region_id = ANY(${regs}::int[])`;
    const rows = none ? [] : await this.db.tx.$queryRaw<{ site_code: string | null; task_code: string | null; name: string | null; state: string; region_id: number | null; due: string | null; end_on: string | null; days: number | null; status: string }[]>(Prisma.sql`
      SELECT (SELECT s.site_code FROM public.sites s WHERE s.id = t.site_id) AS site_code,
             (SELECT d.code FROM public.task_definitions d WHERE d.id = t.task_def_id) AS task_code,
             (SELECT d.name_en FROM public.task_definitions d WHERE d.id = t.task_def_id) AS name,
             t.state::text AS state, t.region_id, t.due_date::text AS due, t.sla_end_date::text AS end_on,
             (t.due_date - public.cal_today())::int AS days, 'overdue' AS status
      FROM public.task_instances t
      WHERE t.state NOT IN ('approved', 'na', 'skipped', 'locked') AND t.due_date IS NOT NULL AND t.due_date < public.cal_today() AND ${vis}
      ORDER BY t.due_date, t.id LIMIT 5000`);
    const today = (await this.db.tx.$queryRaw<{ d: string }[]>(Prisma.sql`SELECT cal_today()::text AS d`))[0]?.d ?? '';
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Overdue');
    const head = ['site', 'task code', 'task', 'state', 'due date', 'days overdue', 'region id'];
    ws.addRow(head).font = { bold: true };
    for (const r of rows) ws.addRow([r.site_code ?? '', r.task_code ?? '', r.name ?? '', r.state, r.due ?? '', r.days === null ? '' : -r.days, r.region_id ?? '']);
    ws.columns = head.map((h) => ({ width: Math.max(14, h.length + 2) }));
    const info = wb.addWorksheet('Info');
    info.addRow([`As of ${today}. Open tasks whose due date has passed (not approved, na, skipped or locked).`]);
    info.addRow(['Read with your own rights: only the regions where you may view Sites are listed.']);
    if (none) info.addRow(['You may not view Sites in any region: the list is empty.']);
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), rows: rows.length, sheets: ['Overdue', 'Info'] };
  }
}
