import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

export interface ExpiryPackResult { buffer: Buffer; rows: number; sheets: string[] }
/**
 * The hook for further one-file lists on the scheduled export (REN-1c: overdue approvals, SLA breaches). A new list adds its kind to EXTRA_PACKS, a service
 * that implements ExtraPack (reads with the caller's own rights, as the Expiry list does) and one line in MasterExportService.extra(). The schedule spec, the
 * request body, the file name and the job part follow from those three; nothing else changes.
 */
export const EXTRA_PACKS = ['expiry'] as const;
export type ExtraPackKind = (typeof EXTRA_PACKS)[number];
export interface ExtraPack { readonly file: string; readonly part: string; build(): Promise<ExpiryPackResult> }
interface Entry { register_key: string; field: string; lead: number }

/**
 * REN-1 item 3 (migration 1536): the Expiry list as a file, run by the existing scheduled export (`pack: expiry`). Nothing new is decided here: the
 * sources are the enabled entries of the setting `expiry.radar`, and the rows are the approved current records whose date has passed or falls within
 * the longest lead time, read as the caller (row-level security) and limited to the regions the caller may view in that register, the same rule as the
 * dashboard alerts strip. A register the caller may not view is left out and the file says so. No new right, table or setting.
 */
@Injectable()
export class ExpiryPackService implements ExtraPack {
  readonly file = 'GSDN_Expiry_List';
  readonly part = 'expiry_list';
export class ExpiryPackService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async entries(): Promise<Entry[]> {
    const cfg = (await this.db.tx.$queryRaw<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'expiry.radar'`))[0]?.v as
      { enabled?: boolean; registers?: Record<string, { field?: unknown; lead_days?: unknown; enabled?: unknown }> } | undefined;
    const out: Entry[] = [];
    if (!cfg || cfg.enabled === false || !cfg.registers || typeof cfg.registers !== 'object') return out;
    for (const [key, v] of Object.entries(cfg.registers)) {
      const field = typeof v?.field === 'string' && /^[a-z][a-z0-9_]{0,40}$/.test(v.field) ? v.field : null;
      const leads = Array.isArray(v?.lead_days) ? v.lead_days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 999) : [];
      if (!field || leads.length === 0 || v?.enabled === false) continue;
      out.push({ register_key: key.split('#')[0] ?? key, field, lead: Math.max(...leads) });
    }
    return out;
  }

  async build(): Promise<ExpiryPackResult> {
    const list: (string | number)[][] = [];
    const left: string[] = [];
    for (const e of await this.entries()) {
      const regs = await this.access.regions(e.register_key, 'view');
      if (regs !== null && regs.length === 0) { left.push(e.register_key); continue; }
      const vis = regs === null ? Prisma.sql`true` : Prisma.sql`r.region_id = ANY(${regs}::int[])`;
      const rows = await this.db.tx.$queryRaw<{ name_en: string | null; label: string | null; site_code: string | null; region_id: number | null; d: string; days: number }[]>(Prisma.sql`
        SELECT (SELECT df.name_en FROM public.register_definitions df WHERE df.register_key = ${e.register_key}) AS name_en,
               coalesce(r.data ->> 'name', r.data ->> 'title', r.data ->> 'item_name') AS label,
               (SELECT s.site_code FROM public.sites s WHERE s.id = r.site_id) AS site_code, r.region_id,
               (r.data ->> ${e.field}) AS d, ((r.data ->> ${e.field})::date - public.cal_today())::int AS days
        FROM public.register_records r
        WHERE r.register_key = ${e.register_key} AND r.is_current AND r.state = 'approved' AND ${vis} AND (r.data ->> ${e.field}) ~ '^\\d{4}-\\d{2}-\\d{2}$'
          AND (r.data ->> ${e.field})::date <= public.cal_today() + ${e.lead}::int
        ORDER BY (r.data ->> ${e.field})::date, r.id LIMIT 5000`);
      for (const r of rows) list.push([r.name_en ?? e.register_key, r.label ?? '', r.site_code ?? '', e.field, r.d, r.days, r.days < 0 ? 'overdue' : 'due soon', r.region_id ?? '']);
    }
    list.sort((a, b) => Number(a[5]) - Number(b[5]));
    const today = (await this.db.tx.$queryRaw<{ d: string }[]>(Prisma.sql`SELECT cal_today()::text AS d`))[0]?.d ?? '';
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Expiry');
    const head = ['register', 'record', 'site', 'date field', 'date', 'days (negative = overdue)', 'status', 'region id'];
    ws.addRow(head).font = { bold: true };
    for (const r of list) ws.addRow(r);
    ws.columns = head.map((h) => ({ width: Math.max(14, h.length + 2) }));
    const info = wb.addWorksheet('Info');
    info.addRow([`As of ${today}. Overdue records and records inside the longest lead time of each enabled source of Settings > Alerts > Expiry.`]);
    info.addRow(['Read with your own rights: only the registers and regions you may view are listed.']);
    if (left.length) info.addRow([`Left out (no view right): ${left.join(', ')}.`]);
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), rows: list.length, sheets: ['Expiry', 'Info'] };
  }
}
