import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import type { ExpiryPackResult, ExtraPack } from './expiry-pack.service';

/**
 * REN-1c (migration 1603): the SLA list as a file, run by the existing scheduled export (`pack: sla`). Rows are the tasks with a running or closed SLA clock past their
 * maximum: still open after the maximum date (`running past max`), or closed after it (`closed late`). Read as the caller (row-level security) and limited to the regions
 * where the caller may view Sites, the same rule as the Expiry list. No new right, table or setting.
 */
@Injectable()
export class SlaPackService implements ExtraPack {
  readonly file = 'GSDN_SLA_Breaches';
  readonly part = 'sla_breaches';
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
             (t.due_date - public.cal_today())::int AS days, CASE WHEN t.sla_end_date IS NULL THEN 'running past max' ELSE 'closed late' END AS status
      FROM public.task_instances t
      WHERE t.sla_start_date IS NOT NULL AND t.due_date IS NOT NULL AND t.state NOT IN ('na', 'skipped') AND ((t.sla_end_date IS NULL AND t.due_date < public.cal_today()) OR t.sla_end_date > t.due_date) AND ${vis}
      ORDER BY t.due_date, t.id LIMIT 5000`);
    const today = (await this.db.tx.$queryRaw<{ d: string }[]>(Prisma.sql`SELECT cal_today()::text AS d`))[0]?.d ?? '';
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('SLA');
    const head = ['site', 'task code', 'task', 'state', 'max date', 'closed on', 'SLA status', 'region id'];
    ws.addRow(head).font = { bold: true };
    for (const r of rows) ws.addRow([r.site_code ?? '', r.task_code ?? '', r.name ?? '', r.state, r.due ?? '', r.end_on ?? '', r.status, r.region_id ?? '']);
    ws.columns = head.map((h) => ({ width: Math.max(14, h.length + 2) }));
    const info = wb.addWorksheet('Info');
    info.addRow([`As of ${today}. Tasks whose SLA clock is past its maximum: open after the max date, or closed after it.`]);
    info.addRow(['Read with your own rights: only the regions where you may view Sites are listed.']);
    if (none) info.addRow(['You may not view Sites in any region: the list is empty.']);
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), rows: rows.length, sheets: ['SLA', 'Info'] };
  }
}
