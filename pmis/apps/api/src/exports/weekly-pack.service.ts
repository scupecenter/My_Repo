import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { authorizeExcelSurface, loadExcelWorkbook, writeExcelWorkbookBuffer } from '../excel/excel-gateway';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { DashboardExtrasService } from '../dashboard/dashboard-extras.service';
import { csvCell, DashboardService, exportRows, exportWorkbook } from '../dashboard/dashboard.service';
import { ProjectStatusService } from '../dashboard/project-status.service';
import { DbService } from '../db/db.service';
import { loadPdfEngineConfig } from '../db/pdf-engine-config';
import { PdfService, escapeHtml } from '../pdf/pdf.service';

type Json = Record<string, unknown>;
type Cell = string | number | null;
export type PackFormat = 'xlsx' | 'pdf' | 'csv';
export interface PackResult { buffer: Buffer; rows: number; sheets: string[]; contentType: string }

const PACK_XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SCURVE_WEEKS = 26;
const TOP_RISKS = 10;

interface StockGroup { group: string; items: number; mixed_units: boolean; received: number; issued: number; returned: number; on_hand: number; reserved: number; available: number }
interface StockSummary { from: string; to: string; totals: Record<string, number>; groups: StockGroup[] }
interface Curve { taken_on: string; progress_pct: number; planned_pct: number | null; spi: number | null }
interface PackData {
  d: Json;
  curve: Curve[];
  risks: { available: boolean; open_total: number | null; top: Json[] };
  stock: StockSummary | null;
  asOf: string;
}

/**
 * The executive weekly pack (dashboard item 7, contract 0.15.861). One file with the numbers the owner reads every week: the dashboard KPIs, the S-curve of the
 * weekly snapshots, the open risks, the delay attribution and the warehouse stock summary (received, issued, remaining). It is produced by the existing scheduled
 * export (export-schedules.service.ts and the Master export job): the same start path, rights, region rules, audit, mail notice and download. Nothing is
 * computed here: the figures are those of the dashboard, the risk card, the snapshots and `wh_stock_summary` (the stock card), read with the caller's own rights.
 * The PDF form is rendered by PdfService (Chromium, no new library). A part the caller may not read is left out and the file says so.
 */
@Injectable()
export class WeeklyPackService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly dashboard: DashboardService,
    private readonly extras: DashboardExtrasService,
    private readonly projectStatus: ProjectStatusService,
    private readonly pdf: PdfService,
  ) {}

  /** The request checks this before the job is created: the dashboard export right, and the PDF engine for the PDF form. */
  async precheck(auth: AuthContext, format: PackFormat): Promise<void> {
    await this.access.requireRegions('dashboard', 'view');
    await authorizeExcelSurface(this.access, auth, 'weekly-pack');
    // DIRECT-ACT-48: the weekly pack reads the same central pmo_exports activation as every PDF
    // consumer, so a switched-off engine, an admin-entered path and the sandbox switch all apply here.
    if (format === 'pdf' && !this.pdf.available(await loadPdfEngineConfig(this.db))) throw problems.validation([{ path: '/format', code: 'pdf_unavailable', message: 'The PDF engine is switched off or was not found. A System Admin can activate it in Settings > PMO export. Use xlsx.' }]);
  }

  private async gather(auth: AuthContext): Promise<PackData> {
    const d = await this.dashboard.get(auth, {});
    const snaps = (await this.projectStatus.snapshots(auth, { limit: '200' })) as { items: (Json & { scope: string; kind: string })[] };
    const curve = snaps.items
      .filter((s) => s.scope === 'project' && s.kind !== 'manual')
      .map((s) => ({ taken_on: String(s.taken_on), progress_pct: Number(s.progress_pct), planned_pct: s.planned_pct === null ? null : Number(s.planned_pct), spi: s.spi === null ? null : Number(s.spi) }))
      .sort((a, b) => a.taken_on.localeCompare(b.taken_on))
      .slice(-SCURVE_WEEKS);
    const ex = (await this.extras.get(auth, {})) as { risk_matrix: { available: boolean; open_total: number | null; top_open_risks: Json[] | null } };
    const risks = { available: ex.risk_matrix.available === true, open_total: ex.risk_matrix.open_total, top: (ex.risk_matrix.top_open_risks ?? []).slice(0, TOP_RISKS) };
    let stock: StockSummary | null = null;
    const wh = await this.access.regions('warehouse', 'view');
    if (wh === null || wh.length > 0) {
      const r = await this.db.tx.$queryRaw<{ r: StockSummary }[]>(Prisma.sql`SELECT wh_stock_summary(NULL::date, NULL::date, ${wh}::int[]) AS r`);
      stock = r[0]?.r ?? null;
    }
    const today = (await this.db.tx.$queryRaw<{ d: string }[]>(Prisma.sql`SELECT cal_today()::text AS d`))[0]?.d ?? new Date().toISOString().slice(0, 10);
    return { d, curve, risks, stock, asOf: today };
  }

  /** The rows of each added sheet, shared by the workbook and the PDF so the two forms always show the same numbers. */
  private tables(p: PackData): { name: string; head: string[]; rows: Cell[][]; note?: string }[] {
    const t: { name: string; head: string[]; rows: Cell[][]; note?: string }[] = [];
    t.push({ name: 'S-curve', head: ['snapshot date', 'actual %', 'planned %', 'SPI'], rows: p.curve.map((c) => [c.taken_on, c.progress_pct, c.planned_pct, c.spi]),
      note: p.curve.length ? undefined : 'No weekly snapshot exists yet.' });
    t.push({ name: 'Risks', head: ['code', 'statement', 'probability', 'impact', 'band', 'owner'],
      rows: p.risks.top.map((r) => [r.risk_code, r.statement, r.probability, r.impact, r.band, r.risk_owner ?? null].map((v) => (v === undefined ? null : v)) as Cell[]),
      note: p.risks.available ? `${p.risks.open_total ?? 0} open risks; the ${TOP_RISKS} highest are listed.` : 'Not shown: you have no view right on the risks register.' });
    t.push({ name: 'Stock summary', head: ['item group', 'items', 'received', 'issued', 'returned', 'on hand', 'reserved', 'remaining (available)', 'mixed units'],
      rows: (p.stock?.groups ?? []).map((g) => [g.group, g.items, g.received, g.issued, g.returned, g.on_hand, g.reserved, g.available, g.mixed_units ? 'yes' : 'no']),
      note: p.stock ? `Period ${p.stock.from} to ${p.stock.to}. Received, issued and returned are posted movements in the period; on hand, reserved and remaining are today's stock.` : 'Not shown: you have no view right on the warehouse.' });
    return t;
  }

  async build(auth: AuthContext, format: PackFormat): Promise<PackResult> {
    await this.precheck(auth, format);
    const p = await this.gather(auth);
    const tables = this.tables(p);
    const rows = tables.reduce((n, x) => n + x.rows.length, 0) + exportRows(p.d).length - 1;
    if (format === 'csv') {
      // The same figures as the workbook and the PDF, one CSV file: KPI rows, delay attribution, then each table under its name.
      const delay = (((p.d.delay ?? {}) as Json).items ?? []) as Json[];
      const sections: unknown[][][] = [
        exportRows(p.d) as unknown[][],
        [['Delay attribution'], ['party', 'late tasks', 'late working days', 'share %'],
          ...delay.map((i) => [i.party, i.late_tasks, i.late_working_days, i.share_pct ?? null])],
        ...tables.map((x) => [[x.name], x.head, ...x.rows, ...(x.note ? [[x.note]] : [])] as unknown[][]),
      ];
      const text = sections.map((rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n')).join('\r\n\r\n');
      return { buffer: Buffer.from(`\uFEFF${text}\r\n`, 'utf8'), rows, sheets: ['KPIs', ...tables.map((x) => x.name)], contentType: 'text/csv; charset=utf-8' };
    }
    if (format === 'pdf') {
      const buffer = await this.pdf.renderHtml(this.html(p, tables), { orientation: 'portrait', title: `PMIS weekly pack ${p.asOf}` }, await loadPdfEngineConfig(this.db));
      return { buffer, rows, sheets: ['KPIs', ...tables.map((x) => x.name)], contentType: 'application/pdf' };
    }
    const base = await exportWorkbook(p.d, [], {});
    const wb = await loadExcelWorkbook('weekly-pack', base, { uploaded: false });
    for (const x of tables) {
      const ws = wb.addWorksheet(x.name);
      ws.addRow(x.head).font = { bold: true };
      for (const r of x.rows) ws.addRow(r.map((c) => (c === null ? null : typeof c === 'number' ? c : String(c))));
      if (x.note) {
        ws.addRow([]);
        ws.addRow([x.note]);
      }
      ws.columns = x.head.map((h, i) => ({ width: i === 1 && x.name === 'Risks' ? 60 : Math.max(14, h.length + 2) }));
      ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
    }
    const buffer = await writeExcelWorkbookBuffer('weekly-pack', wb);
    return { buffer, rows, sheets: ['Project Overview', ...tables.map((x) => x.name)], contentType: PACK_XLSX_TYPE };
  }

  private html(p: PackData, tables: { name: string; head: string[]; rows: Cell[][]; note?: string }[]): string {
    const table = (head: string[], rows: Cell[][]) =>
      `<table><thead><tr>${head.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const kpi = exportRows(p.d);
    const delay = (((p.d.delay ?? {}) as Json).items ?? []) as Json[];
    const sections = [
      `<h2>KPIs</h2>${table(kpi[0] as string[], kpi.slice(1).filter((r) => ['view', 'headline', 'project status', 'health index', 'sla', 'issues', 'final closure'].includes(String(r[0]))))}`,
      `<h2>Delay attribution</h2>${table(['party', 'late tasks', 'late working days', 'share %'], delay.map((i) => [i.party as string, i.late_tasks as number, i.late_working_days as number, (i.share_pct ?? null) as number | null]))}`,
      ...tables.map((x) => `<h2>${escapeHtml(x.name)}</h2>${x.note ? `<p class="n">${escapeHtml(x.note)}</p>` : ''}${x.rows.length ? table(x.head, x.rows) : ''}`),
    ];
    return `<style>body{font-family:sans-serif;font-size:10pt}h1{font-size:15pt}h2{font-size:12pt;margin:14px 0 4px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:2px 5px;text-align:start}th{background:#eee}.n{margin:2px 0 4px;color:#555}</style><h1>Workspace, executive weekly pack, ${escapeHtml(p.asOf)}</h1>${sections.join('')}`;
  }
}
