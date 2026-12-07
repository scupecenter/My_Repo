import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { StepUpService } from '../auth/step-up.service';
import { PdfService } from '../pdf/pdf.service';
import { problems, ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { CompanyScoreService } from '../contractors/company-score.service';
import { MailService } from '../mail/mail.service';
import { RegistersService } from '../registers/registers.service';
import { joinRuns, joinSchema } from './report-join';
import { applyCanvas, applyLayout, layoutShape } from './report-layout';
import { sortRunRows } from './report-sort';
import { isSourceKey, REPORT_GROUPS, REPORTS, reportByKey, SOURCE_PREFIX, sourceRegisterOf, type ReportBy, type ReportDef } from './report-catalogue';
import { reportHtml } from './report-html';

/** One report run reads at most this many rows (Settings > Reports sets a lower limit in step 5). */
export const MAX_ROWS = 5000;
const PAGE = 200;
export type ReportFormat = 'csv' | 'pdf' | 'email';
export interface ReportsConfig { logo: boolean; header_en: string; header_ar: string; formats: Record<string, ReportFormat[]>; row_limit: number; hidden: string[]; retention_days: number }
interface ConfigJson { config: ReportsConfig; updated_at: string | null; updated_by: string | null; version: number; can_edit: boolean }
const configBody = z.object({
  reason: z.string().trim().min(3).max(1000),
  logo: z.boolean(),
  header_en: z.string().max(120),
  header_ar: z.string().max(120),
  formats: z.record(z.string().min(1).max(60), z.array(z.enum(['csv', 'pdf', 'email'])).max(3)),
  row_limit: z.number().int().min(100).max(5000),
  hidden: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,59}$/)).max(50),
  retention_days: z.number().int().min(30).max(3650),
}).strict();

const runShape = {
  region_id: z.number().int().min(1).max(99).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  company_id: z.string().uuid().optional(),
  group_by: z.enum(['state', 'region', 'record_type', 'site_code']).optional(),
  /** Sort the rows by one column of the report (0.15.1742). */
  sort_by: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).optional(),
  sort_dir: z.enum(['asc', 'desc']).optional(),
  join: joinSchema.optional(),
  ...layoutShape,
};
const runBody = z.object(runShape).strict();
const sendBody = z.object({ ...runShape, recipients: z.array(z.string().uuid()).min(1).max(20), note: z.string().max(500).optional() }).strict();

/** 8627: a notice to the saved contacts of a company. The same run options as a send, the contacts instead of the system users. */
const sendContactsBody = z.object({ ...runShape, contact_ids: z.array(z.string().uuid()).min(1).max(20), note: z.string().max(500).optional(), format: z.enum(['text', 'pdf', 'upload']).default('text') }).strict();
/** 8630: the switch and the file options in one save (System Admin, a reason, step-up). A key that is not sent keeps its value. */
const companySwitchBody = z.object({
  reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), text_enabled: z.boolean().optional(), attachments_enabled: z.boolean().optional(), allowed_types: z.array(z.string().max(10)).max(30).optional(),
  allow_upload: z.boolean().optional(), allow_executables: z.boolean().optional(), max_attachment_kb: z.number().int().min(100).max(10240).optional(),
}).strict();
const optionsQuery = z.object({ party_id: z.string().uuid() });

/** A multipart request carries a single field `payload` (the JSON body as text) and the file. A JSON request passes through unchanged. */
function fromForm(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const o = raw as Record<string, unknown>;
  if (typeof o.payload !== 'string') return raw;
  try { return JSON.parse(o.payload); } catch { return {}; }
}
export interface UploadedBlob { originalname: string; buffer: Buffer; size: number }
interface ContactFile { filename: string; buffer: Buffer; source: 'generated' | 'upload' }
interface CompanyContactsCfg { enabled: boolean; text_enabled: boolean; attachments_enabled: boolean; allowed_types: string[]; allow_upload: boolean; allow_executables: boolean; max_attachment_kb: number; file_types: Record<string, string>; updated_at: string | null; updated_by: string | null; version: number; can_edit: boolean }

type Col = { code: string; label_en: string; label_ar: string; kind: 'text' | 'number' | 'date'; width?: 'narrow' | 'normal' | 'wide' };
type Item = Record<string, unknown>;
export interface ReportRun {
  key: string; title_en: string; title_ar: string; as_of: string; freshness: 'live';
  /** The register the rows come from, so a row opens its record (drill-down); null when the rows are not register records. */
  register?: string | null;
  params: { region_id: number | null; from: string | null; to: string | null; company_id: string | null; group_by: ReportBy };
  columns: Col[]; rows: Record<string, unknown>[]; truncated: boolean;
  groups: { key: string; label: string; count: number; sums: Record<string, number> }[];
  totals: { count: number; sums: Record<string, number> };
  chart: { type: 'bar'; series: { label: string; value: number }[] };
  /** Cells painted by the colour rules of the run (R4): row index into `rows`, column code, colour. Absent when no rule matched or none was given. */
  /** The full column list when a canvas hides or reorders columns (R3), so the page can offer the ones left out. */
  available_columns?: Col[];
  cell_colours?: { row: number; column: string; colour: 'red' | 'amber' | 'green' }[];
  brand: { logo: boolean; header_en: string; header_ar: string };
}

const BUILT_IN: Col[] = [
  { code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' },
  { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'text' },
  { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' },
  { code: 'created_at', label_en: 'Created', label_ar: 'تاريخ الإنشاء', kind: 'date' },
];

/**
 * Ready reports (Report Center, step 1). A run reads the register through RegistersService.listRecords, so the caller's view grant, regions and row rules are the
 * register screen's own: a report never shows more than the screen. Grouping, totals and the chart series are computed here from the rows read; the result is stamped
 * with the time it was read (as of) so a figure can be traced.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly registers: RegistersService, private readonly mail: MailService, private readonly score: CompanyScoreService, private readonly stepUp: StepUpService, private readonly pdf: PdfService) {}

  private async configJson(): Promise<ConfigJson> {
    const r = await this.db.tx.$queryRaw<{ j: ConfigJson }[]>(Prisma.sql`SELECT reports_config_json() AS j`);
    return r[0]!.j;
  }

  /** The formats the caller may use: a System Admin all of them; otherwise the union over the caller's active roles, where a role that is not listed keeps all formats. */
  async allowedFormats(cfg?: ReportsConfig): Promise<ReportFormat[]> {
    const c = cfg ?? (await this.configJson()).config;
    const all: ReportFormat[] = ['csv', 'pdf', 'email'];
    const admin = await this.db.tx.$queryRaw<{ a: boolean }[]>(Prisma.sql`SELECT app_actor_is_system_admin() AS a`);
    if (admin[0]?.a || Object.keys(c.formats).length === 0) return all;
    const roles = await this.db.tx.$queryRaw<{ code: string }[]>(Prisma.sql`
      SELECT DISTINCT r.code FROM user_role_assignments a JOIN roles r ON r.id = a.role_id
      WHERE a.user_id = app_actor() AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())`);
    if (roles.length === 0 || roles.some((r) => !(r.code in c.formats))) return all;
    return all.filter((f) => roles.some((r) => c.formats[r.code]?.includes(f)));
  }

  /** 403 unless the caller's roles allow this format (Settings > Reports). */
  async requireFormat(f: ReportFormat): Promise<void> {
    if (!(await this.allowedFormats()).includes(f)) throw problems.forbidden('action_forbidden', 'This format is not allowed for your role (Settings > Reports).');
  }

  /** The workspace logo (Settings > Identity) as a data URI for the PDF header, only when Settings > Reports switches it on and an enabled logo exists. */
  async logoDataUri(run: ReportRun): Promise<string | null> {
    if (!run.brand.logo) return null;
    const r = await this.db.tx.$queryRaw<{ mime: string; bytes: Buffer }[]>(Prisma.sql`SELECT mime, bytes FROM ui_asset_get('logo')`);
    const row = r[0];
    if (!row || !/^image\/(png|jpeg|webp|svg\+xml)$/.test(row.mime)) return null;
    return `data:${row.mime};base64,${Buffer.from(row.bytes).toString('base64')}`;
  }

  /** GET /settings/reports: everyone signed in reads it (the page needs the header and the formats); the System Admin or an all-regions settings delegate changes it. */
  async getConfig() {
    const j = await this.configJson();
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    const roles = await this.db.tx.$queryRaw<{ code: string; name_en: string; name_ar: string | null }[]>(Prisma.sql`SELECT code, name_en, name_ar FROM roles ORDER BY sort, code`);
    return { ...j.config, roles, reports: REPORTS.map((r) => ({ key: r.key, title_en: r.title_en, title_ar: r.title_ar })), allowed_formats: await this.allowedFormats(j.config), updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };
  }

  async putConfig(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...config } = parse(configBody, raw);
    const unknown = config.hidden.filter((k) => !reportByKey(k) && !isSourceKey(k));
    if (unknown.length) throw problems.validation(unknown.map((k) => ({ path: '/hidden', code: 'unknown_report', message: `Not a ready report: ${k.slice(0, 40)}.` })));
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_reports_config(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version}::int)`);
    return this.getConfig();
  }

  /** The ready reports the caller may run: the register must be one the caller can view in at least one region. */
  async library(): Promise<{ groups: { key: string; label_en: string; label_ar: string }[]; items: Omit<ReportDef, 'register'>[] }> {
    const items: Omit<ReportDef, 'register'>[] = [];
    const modules = await this.moduleOf(REPORTS.filter((r) => !r.source).map((r) => r.register));
    const cfg = (await this.configJson()).config;
    for (const r of REPORTS) {
      if (cfg.hidden.includes(r.key)) continue;
      const mod = r.source ? 'contractors' : modules.get(r.register);
      if (!mod) continue;
      const regs = await this.access.regions(mod, 'view');
      if (regs !== null && regs.length === 0) continue;
      const { register: _register, source: _source, ...pub } = r;
      void _register; void _source;
      items.push(pub);
    }
    const taken = new Set(REPORTS.filter((r) => !r.source).map((r) => r.register));
    for (const d of await this.sourceDefs()) {
      if (cfg.hidden.includes(d.key) || taken.has(d.register)) continue;
      const mod = d.module;
      const regs = await this.access.regions(mod, 'view');
      if (regs !== null && regs.length === 0) continue;
      items.push({ key: d.key, group: 'sources', title_en: d.title_en, title_ar: d.title_ar, group_by: d.group_by, default_view: 'table' });
    }
    const groups = Object.entries(REPORT_GROUPS).map(([key, [label_en, label_ar]]) => ({ key, label_en, label_ar }));
    return { groups, items };
  }

  /**
   * Send by email (step 4a): runs the report as the caller, saves the figures with the as-of time as a snapshot, logs one row per recipient and queues a plain text mail
   * (kind report_ready) with a link and no data. Recipients are active system users only. The recipient opens the report under their own grants and regions, so sending
   * never widens what anyone can see. A recipient with no address on file is logged as skipped.
   */
  async send(auth: AuthContext, key: string, raw: unknown) {
    await this.requireFormat('email');
    const b = parse(sendBody, raw ?? {});
    const { recipients, note, ...params } = b;
    const run = await this.run(auth, key, params);
    const sent = await this.db.tx.$queryRaw<{ r: { id: string } }[]>(Prisma.sql`
      SELECT report_delivery_send(${key}::text, ${JSON.stringify(run.params)}::jsonb, ${JSON.stringify(run)}::jsonb, ${run.as_of}::timestamptz, ${run.totals.count}::int, ${recipients}::uuid[], ${note ?? null}::text) AS r`);
    const id = sent[0]!.r.id;
    const flat = (v: string): string => v.replace(/[\r\n]+/g, ' ');
    const nm = flat(run.title_en).slice(0, 80);
    const when = run.as_of.slice(0, 16).replace('T', ' ');
    const link = `{{app_url}}/reports/center?report=${key}`;
    const en = `A report was shared with you: "${nm}", as of ${when} UTC.${note ? ` Note: ${flat(note)}` : ''} Open it here, it shows what your own access allows: ${link}`;
    const ar = `تمت مشاركة تقرير معك: "${flat(run.title_ar).slice(0, 80)}"، كما في ${when} بالتوقيت العالمي.${note ? ` ملاحظة: ${flat(note)}` : ''} افتحه هنا، ويعرض ما تسمح به صلاحياتك: ${link}`;
    for (const uid of recipients) {
      await this.db.tx.$executeRaw`SAVEPOINT pmis_report_mail`;
      try {
        const mailId = await this.mail.sendToUser(uid, { kind: 'report_ready', subject: `GSDN Workspace: report shared, ${nm}`, text: `${en}\n\n${ar}`, dedupKey: `report_ready:${id}:${uid}` });
        await this.db.tx.$executeRaw`RELEASE SAVEPOINT pmis_report_mail`;
        await this.db.tx.$executeRaw(Prisma.sql`SELECT report_delivery_mark(${id}::uuid, ${uid}::uuid, ${mailId ? 'queued' : 'skipped'}::text, ${mailId}::text, ${mailId ? null : 'No valid address on file.'}::text)`);
      } catch (e) {
        await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT pmis_report_mail`;
        await this.db.tx.$executeRaw(Prisma.sql`SELECT report_delivery_mark(${id}::uuid, ${uid}::uuid, 'failed'::text, NULL::text, ${(e instanceof Error ? e.message : 'failed').slice(0, 200)}::text)`);
      }
    }
    return { id, as_of: run.as_of, recipients: recipients.length };
  }

  /**
   * 8627: the switch "send to company contacts" (Settings > Data > Reports). OFF by default; while OFF nothing leaves the system for a contact.
   * Read by everyone signed in (the send form shows why it is disabled); changed only by a System Admin or an all-regions settings delegate (a reason, If-Match; audited).
   */
  async getCompanyContactsSwitch(): Promise<CompanyContactsCfg> {
    const r = await this.db.tx.$queryRaw<{ j: CompanyContactsCfg }[]>(Prisma.sql`SELECT reports_company_contacts_json() AS j`);
    return r[0]!.j;
  }

  /** The switch and the file options (8630): the gate of the switch is the admin edit of Settings; a change to a file option needs a System Admin with step-up; a reason and If-Match; audited by the database. */
  async putCompanyContactsSwitch(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...cfg } = parse(companySwitchBody, raw);
    // the switch and the text form keep the gate of 8627; a change to a file option needs a System Admin with step-up (the database checks it again)
    const cur = await this.getCompanyContactsSwitch();
    const fileKeys = ['attachments_enabled', 'allowed_types', 'allow_upload', 'allow_executables', 'max_attachment_kb'] as const;
    if (fileKeys.some((k) => cfg[k] !== undefined && JSON.stringify(cfg[k]) !== JSON.stringify(cur[k]))) {
      if (!(await this.access.isSystemAdmin())) throw problems.forbidden('action_forbidden', 'Only a System Admin changes the file options for company contacts.');
      await this.stepUp.require(auth);
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_save_reports_company_contacts(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int)`);
    return this.getCompanyContactsSwitch();
  }

  /** GET /reports/company-contacts/options?party_id=...: what the send form offers for one company. Needs the right to send; while the switch is OFF it offers nothing. */
  async companyContactOptions(q: Record<string, unknown>) {
    const { party_id } = parse(optionsQuery, q);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT report_company_require_sender()::text`);
    const s = await this.getCompanyContactsSwitch();
    if (!s.enabled) return { enabled: false, text_enabled: s.text_enabled, attachments_enabled: false, allowed_types: [] as string[], allow_upload: false, pdf_available: false, max_attachment_kb: s.max_attachment_kb, contacts: [] as unknown[] };
    const r = await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`SELECT report_company_contact_options(${party_id}::uuid) AS j`);
    return { enabled: true, text_enabled: s.text_enabled, attachments_enabled: s.attachments_enabled, allowed_types: s.allowed_types, allow_upload: s.allow_upload && s.attachments_enabled, pdf_available: this.pdf.available(), max_attachment_kb: s.max_attachment_kb, contacts: r[0]!.j };
  }

  private bad(path: string, code: string, message: string) { return new ProblemException(422, 'validation_failed', { errors: [{ path, code, message }] }); }

  /** The report as a PDF, made the way the PDF action makes it (the PDF format must be allowed for the caller's role). */
  private async pdfOf(run: ReportRun): Promise<Buffer> {
    return this.pdf.renderHtml(reportHtml(run, await this.logoDataUri(run)), { orientation: 'landscape', title: run.title_en });
  }

  /** The file a send would attach: none for the text form, the PDF of the run, or the sender's own file. The Settings check is made here (the preview shows a refusal) and again by the database. */
  private async contactFile(run: ReportRun, format: 'text' | 'pdf' | 'upload', upload?: UploadedBlob): Promise<ContactFile | null> {
    const s = await this.getCompanyContactsSwitch();
    if (format === 'text') {
      if (upload) throw this.bad('/file', 'invalid', 'A file is accepted only with the upload form.');
      if (!s.text_enabled) throw this.bad('/format', 'format_off', 'The text form is switched off in Settings.');
      return null;
    }
    if (!s.attachments_enabled) throw this.bad('/format', 'attachments_off', 'Attachments are switched off in Settings.');
    let f: ContactFile;
    if (format === 'upload') {
      if (!s.allow_upload) throw this.bad('/file', 'upload_off', 'Uploading a file is switched off in Settings.');
      if (!upload || !upload.buffer?.length) throw this.bad('/file', 'empty_file', 'Choose a file.');
      f = { filename: upload.originalname, buffer: upload.buffer, source: 'upload' };
    } else {
      if (upload) throw this.bad('/file', 'invalid', 'A file is accepted only with the upload form.');
      if (!this.pdf.available()) throw this.bad('/format', 'pdf_unavailable', 'The PDF engine is not installed on the server.');
      await this.requireFormat('pdf');
      f = { filename: `${run.key}.pdf`, buffer: await this.pdfOf(run), source: 'generated' };
    }
    const c = await this.db.tx.$queryRaw<{ c: string | null }[]>(Prisma.sql`SELECT report_contact_file_check(${f.filename}::text, ${f.buffer}::bytea, reports_company_contacts_json()) AS c`);
    if (c[0]!.c) throw this.bad('/file', c[0]!.c, 'The file is not accepted by the Settings.');
    return f;
  }

  /** The notice for one contact: no figures, no link. The file, when there is one, is named but its content is never put in the text. */
  private notice(run: ReportRun, company: string, note: string | undefined, file: ContactFile | null) {
    const flat = (v: string): string => v.replace(/[\r\n]+/g, ' ');
    const nm = flat(run.title_en).slice(0, 80);
    const nmAr = flat(run.title_ar).slice(0, 80);
    const when = run.as_of.slice(0, 16).replace('T', ' ');
    const co = flat(company).slice(0, 80);
    const en = file
      ? `Telecom Site Delivery Workspace: a report for ${co}: "${nm}", as of ${when} UTC. The report is attached as a file.${note ? ` Note: ${flat(note)}` : ''}`
      : `Telecom Site Delivery Workspace: a report for ${co} is ready: "${nm}", as of ${when} UTC.${note ? ` Note: ${flat(note)}` : ''} This mail is a notice only and holds no figures. Please ask your contact in the project team for the report.`;
    const ar = file
      ? `منصة إدارة تسليم مواقع الاتصالات: تقرير ${co}: "${nmAr}"، كما في ${when} بالتوقيت العالمي. التقرير مرفق كملف.${note ? ` ملاحظة: ${flat(note)}` : ''}`
      : `منصة إدارة تسليم مواقع الاتصالات: تقرير ${co} جاهز: "${nmAr}"، كما في ${when} بالتوقيت العالمي.${note ? ` ملاحظة: ${flat(note)}` : ''} هذه الرسالة إشعار فقط ولا تتضمن أي أرقام. يرجى طلب التقرير من جهة الاتصال في فريق المشروع.`;
    return { subject: `Telecom Site Delivery Workspace: report notice, ${nm}`, text: `${en}\n\n${ar}` };
  }

  /** The common start of a preview and a send: the right, the switch and the contacts are checked before anything is run. */
  private async prepareContacts(auth: AuthContext, key: string, raw: unknown) {
    const b = parse(sendContactsBody, fromForm(raw) ?? {});
    const { contact_ids, note, format, ...params } = b;
    const regs = await this.access.regions('contractors', 'view');
    if (regs !== null && regs.length === 0) throw problems.forbidden('action_forbidden', 'You need view on Companies to send to company contacts.');
    await this.db.tx.$queryRaw(Prisma.sql`SELECT report_company_require_sender()::text`);
    await this.requireFormat('email');
    const prep = await this.db.tx.$queryRaw<{ j: { id: string; name: string; email: string; company: string }[] }[]>(Prisma.sql`SELECT report_company_prepare(${contact_ids}::uuid[]) AS j`); // refuses while the switch is OFF, before anything is run
    const run = await this.run(auth, key, params);
    return { contact_ids, note, format, run, contacts: prep[0]!.j };
  }

  /** POST /reports/:key/send-contacts/preview: the exact subject, text, addresses and file a send would use. Sends and saves nothing. */
  async previewContacts(auth: AuthContext, key: string, raw: unknown, upload?: UploadedBlob) {
    const p = await this.prepareContacts(auth, key, raw);
    const file = await this.contactFile(p.run, p.format, upload);
    const first = p.contacts[0]!;
    const n = this.notice(p.run, first.company, p.note, file);
    return { subject: n.subject, body: n.text, format: p.format, attachment: file ? { filename: file.filename, size_bytes: file.buffer.length, source: file.source } : null, recipients: p.contacts.map((c) => ({ id: c.id, name: c.name, email: c.email })) };
  }

  /** POST /reports/:key/send-contacts/preview-file: the generated PDF a send would attach. Sends nothing. */
  async previewContactsFile(auth: AuthContext, key: string, raw: unknown): Promise<{ filename: string; buffer: Buffer; mime: string }> {
    const p = await this.prepareContacts(auth, key, raw);
    if (p.format !== 'pdf') throw this.bad('/format', 'invalid', 'Only a generated form has a file to preview.');
    const f = await this.contactFile(p.run, 'pdf');
    return { filename: f!.filename, buffer: f!.buffer, mime: 'application/pdf' };
  }

  /**
   * 8627: a notice to the saved contacts of a company. 8630 adds the form: text only (the report name, the as-of time and the note; no figures, no link), or the report as a PDF, or a file the
   * sender uploads, each only when a System Admin allowed it in Settings. The sender needs the view and edit rights of Contractors (or System Admin). The gate is the database: while the
   * switch is OFF this refuses (403 action_forbidden) before the report is even run. The contacts must be active, with an address, of an active company. The mail kind is
   * report_company_contact: it goes to an outside address only when the Mail policy sets that kind to internal_external, otherwise it is held back and the log says skipped.
   * The run is saved as a snapshot like a send to users and each contact is logged with the address used.
   */
  async sendToContacts(auth: AuthContext, key: string, raw: unknown, upload?: UploadedBlob) {
    const p = await this.prepareContacts(auth, key, raw);
    const file = await this.contactFile(p.run, p.format, upload);
    const sent = await this.db.tx.$queryRaw<{ r: { id: string; contacts: { id: string; name: string; email: string; company: string }[] } }[]>(Prisma.sql`
      SELECT report_company_delivery_send(${key}::text, ${JSON.stringify(p.run.params)}::jsonb, ${JSON.stringify(p.run)}::jsonb, ${p.run.as_of}::timestamptz, ${p.run.totals.count}::int, ${p.contact_ids}::uuid[], ${p.note ?? null}::text) AS r`);
    const { id, contacts } = sent[0]!.r;
    for (const c of contacts) {
      const n = this.notice(p.run, c.company, p.note, file);
      await this.db.tx.$executeRaw`SAVEPOINT pmis_report_company_mail`;
      try {
        const mailId = await this.mail.sendToAddress(c.email, { kind: 'report_company_contact', subject: n.subject, text: n.text, dedupKey: `report_company:${id}:${c.id}` });
        const st = mailId ? (await this.db.tx.$queryRaw<{ s: string }[]>(Prisma.sql`SELECT report_company_mail_result(${id}::uuid, ${c.id}::uuid, ${mailId}::uuid, ${file?.filename ?? null}::text, ${file?.buffer ?? null}::bytea, ${file?.source ?? null}::text) AS s`))[0]!.s : 'not_queued';
        await this.db.tx.$executeRaw`RELEASE SAVEPOINT pmis_report_company_mail`;
        const ok = st === 'queued';
        await this.db.tx.$executeRaw(Prisma.sql`SELECT report_company_delivery_mark(${id}::uuid, ${c.id}::uuid, ${ok ? 'queued' : 'skipped'}::text, ${mailId}::text, ${ok ? null : st === 'suppressed' ? 'Held back by the Mail policy.' : 'The mail was not queued.'}::text)`);
      } catch (e) {
        await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT pmis_report_company_mail`;
        await this.db.tx.$executeRaw(Prisma.sql`SELECT report_company_delivery_mark(${id}::uuid, ${c.id}::uuid, 'failed'::text, NULL::text, ${(e instanceof Error ? e.message : 'failed').slice(0, 200)}::text)`);
      }
    }
    return { id, as_of: p.run.as_of, contacts: contacts.length };
  }

  /** The delivery log: the caller's own sends (all of them for a System Admin with Settings view). */
  async deliveries(limit?: number) {
    const rows = await this.db.tx.$queryRaw<{ r: unknown[] }[]>(Prisma.sql`SELECT report_delivery_list(${limit ?? 50}::int) AS r`);
    return { items: rows[0]!.r };
  }

  /** The figures of one delivery as they were read. */
  async snapshot(id: string): Promise<unknown> {
    if (!z.string().uuid().safeParse(id).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT report_delivery_snapshot(${id}::uuid) AS r`);
    return rows[0]!.r;
  }

  async run(auth: AuthContext, key: string, raw: unknown): Promise<ReportRun> {
    const p = parse(runBody, raw ?? {});
    let base = await this.runBase(auth, key, raw);
    if (p.join) base = await this.joinRun(auth, key, base, p);
    const out = applyCanvas(applyLayout(base, p.calc, p.colours), p.canvas);
    // m076 (0.15.1742): the sort applies last, so a joined (r_) or calculated column can be sorted on too; groups, totals and the chart do not depend on the row order
    const sorted = sortRunRows(out, p.sort_by, p.sort_dir);
    if (!sorted) throw problems.validation([{ path: '/sort_by', code: 'invalid', message: 'The report has no such column.' }]);
    return sorted;
  }

  /** Join (R3 add-on): the right source is read like any report, under the caller's own access, with the same region and period; then rows are matched in memory. */
  private async joinRun(auth: AuthContext, key: string, left: ReportRun, p: z.infer<typeof runBody>): Promise<ReportRun> {
    const j = p.join!;
    const ld = await this.defOf(key);
    const rd = await this.defOf(j.source);
    if (!ld || !rd || ld.source || rd.source || j.source === key) throw problems.validation([{ path: '/join/source', code: 'invalid', message: 'Pick another source that is a register (not the ranking).' }]);
    const right = await this.runBase(auth, j.source, { ...(p.region_id !== undefined ? { region_id: p.region_id } : {}), ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}) });
    const out = joinRuns(left, right, j, (await this.configJson()).config.row_limit);
    if (!out) throw problems.validation([{ path: '/join', code: 'invalid', message: 'A key column is not in its source.' }]);
    return out;
  }

  private async runBase(auth: AuthContext, key: string, raw: unknown): Promise<ReportRun> {
    const def = await this.defOf(key);
    const cfg = (await this.configJson()).config;
    if (!def || cfg.hidden.includes(key)) throw problems.notFound();
    const p = parse(runBody, raw ?? {});
    if (def.source === 'company_score') return this.rankingRun(auth, def, cfg, p.group_by ?? def.group_by);
    const by: ReportBy = p.group_by ?? def.group_by;
    const columns = await this.columnsOf(def.register);
    const rows: Item[] = [];
    let truncated = false;
    let cursor: string | null = null;
    const q: Record<string, unknown> = { limit: String(PAGE) };
    if (p.region_id !== undefined) q.region_id = String(p.region_id);
    for (;;) {
      const page: { items: unknown[]; page: { next_cursor: string | null } } = await this.registers.listRecords(auth, def.register, { ...q, ...(cursor ? { cursor } : {}) });
      for (const it of page.items as Item[]) {
        const created = it.created_at instanceof Date ? it.created_at.toISOString() : String(it.created_at ?? '');
        const day = created.slice(0, 10);
        if (p.from && day && day < p.from) continue;
        if (p.to && day && day > p.to) continue;
        // m076: the company option of the Report Center narrows the run to the records that name the company (record column external_party_id)
        if (p.company_id && String(it.external_party_id ?? '') !== p.company_id) continue;
        if (it.state === 'voided') continue;
        if (rows.length >= cfg.row_limit) { truncated = true; break; }
        rows.push(this.flat(it, created, columns));
      }
      cursor = page.page.next_cursor;
      if (!cursor || truncated) break;
    }
    const numeric = columns.filter((c) => c.kind === 'number').map((c) => c.code);
    const groups = new Map<string, { key: string; label: string; count: number; sums: Record<string, number> }>();
    const totals = { count: rows.length, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
    for (const r of rows) {
      const gk = String(r[by] ?? '');
      const g = groups.get(gk) ?? { key: gk, label: gk || '-', count: 0, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
      g.count++;
      for (const c of numeric) {
        const v = Number(r[c]);
        if (Number.isFinite(v) && r[c] !== null && r[c] !== '') { g.sums[c] = (g.sums[c] ?? 0) + v; totals.sums[c] = (totals.sums[c] ?? 0) + v; }
      }
      groups.set(gk, g);
    }
    const list = [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return {
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: new Date().toISOString(), freshness: 'live', register: def.register,
      params: { region_id: p.region_id ?? null, from: p.from ?? null, to: p.to ?? null, company_id: p.company_id ?? null, group_by: by },
      brand: { logo: cfg.logo, header_en: cfg.header_en, header_ar: cfg.header_ar },
      columns, rows, truncated, groups: list, totals,
      chart: { type: 'bar', series: list.map((g) => ({ label: g.label, value: g.count })) },
    };
  }

  /** Built-in columns, then the register's list columns (active, shown in the list), numbers marked so they total. */
  /**
   * The contractor and company ranking (step 6): the first ready report. It reads the scoring engine of K5 (the same numbers as the Companies ranking and the
   * dashboard scorecard), best total first. Nothing is typed here: every figure is computed on read, so the as-of stamp is the time of the read. Needs the
   * contractors view. The band (Strong 80 to 100, Fair 60 to 79, Weak 0 to 59, No data) is the grouping.
   */
  private async rankingRun(auth: AuthContext, def: ReportDef, cfg: ReportsConfig, by: ReportBy): Promise<ReportRun> {
    const r = await this.score.ranking(auth);
    const band = (t: number | null) => (t === null ? 'No data' : t >= 80 ? 'Strong 80 to 100' : t >= 60 ? 'Fair 60 to 79' : 'Weak 0 to 59');
    const FACTOR_LABELS: Record<string, [string, string]> = {
      schedule: ['Schedule', 'الجدول الزمني'], quality: ['Quality', 'الجودة'], snags: ['Snags', 'الملاحظات'], delays: ['Delays', 'التأخير'],
      cost_of_delay: ['Cost of delay', 'كلفة التأخير'], completed_work: ['Completed work', 'الأعمال المنجزة'], compliance: ['Compliance', 'الالتزام'], responsiveness: ['Responsiveness', 'سرعة الاستجابة'],
    };
    const columns: Col[] = [
      { code: 'rank', label_en: 'Rank', label_ar: 'الترتيب', kind: 'text' },
      { code: 'name', label_en: 'Company', label_ar: 'الشركة', kind: 'text' },
      { code: 'total', label_en: 'Score', label_ar: 'التقييم', kind: 'text' },
      { code: 'state', label_en: 'Band', label_ar: 'الفئة', kind: 'text' },
      ...Object.keys(FACTOR_LABELS).map((f) => ({ code: f, label_en: `${FACTOR_LABELS[f]![0]} (${(r.weights as Record<string, number>)[f] ?? 0}%)`, label_ar: `${FACTOR_LABELS[f]![1]} (${(r.weights as Record<string, number>)[f] ?? 0}%)`, kind: 'text' as const })),
      { code: 'adjustment', label_en: 'Manual adjustment', label_ar: 'التعديل اليدوي', kind: 'text' },
    ];
    const rows: Item[] = r.items.slice(0, cfg.row_limit).map((s, i) => {
      const row: Item = { rank: s.total === null ? '' : String(i + 1), name: s.name, total: s.total === null ? '' : String(s.total), state: band(s.total), adjustment: s.adjustment ? `${s.adjustment.points > 0 ? '+' : ''}${s.adjustment.points}` : '' };
      for (const f of s.factors) row[f.factor] = f.value === null ? '' : String(f.value);
      return row;
    });
    const groups = new Map<string, number>();
    for (const x of rows) groups.set(String(x.state), (groups.get(String(x.state)) ?? 0) + 1);
    const list = [...groups.entries()].map(([k, n]) => ({ key: k, label: k, count: n, sums: {} as Record<string, number> })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return {
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: r.as_of, freshness: 'live',
      params: { region_id: null, from: null, to: null, company_id: null, group_by: by },
      brand: { logo: cfg.logo, header_en: cfg.header_en, header_ar: cfg.header_ar },
      columns, rows, truncated: r.items.length > rows.length, groups: list, totals: { count: rows.length, sums: {} },
      chart: { type: 'bar', series: list.map((g) => ({ label: g.label, value: g.count })) },
    };
  }

  private async columnsOf(register: string): Promise<Col[]> {
    const rf = await this.db.tx.$queryRaw<{ code: string; label_en: string; label_ar: string | null; field_type: string }[]>(Prisma.sql`
      SELECT code, label_en, label_ar, field_type FROM register_fields
      WHERE register_key = ${register} AND is_active AND in_list AND NOT derived ORDER BY sort_order, code LIMIT 12`);
    const extra = rf.map((f): Col => ({
      code: f.code, label_en: f.label_en, label_ar: f.label_ar ?? f.label_en,
      kind: f.field_type === 'number' ? 'number' : f.field_type === 'date' ? 'date' : 'text',
    }));
    const seen = new Set(BUILT_IN.map((c) => c.code));
    return [...BUILT_IN, ...extra.filter((c) => !seen.has(c.code))];
  }

  private flat(it: Item, created: string, columns: Col[]): Record<string, unknown> {
    const data = (it.data ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const c of columns) {
      if (c.code === 'site_code') out[c.code] = it.site_code ?? null;
      else if (c.code === 'region') out[c.code] = it.region_id ?? null;
      else if (c.code === 'state') out[c.code] = it.state ?? null;
      else if (c.code === 'created_at') out[c.code] = created;
      else out[c.code] = data[c.code] ?? null;
    }
    out.record_type = it.record_type ?? null;
    out.external_party_id = it.external_party_id ?? null;
    out.id = it.id ?? it.entity_id ?? null;
    return out;
  }

  /** The source definitions (R2): every enabled, active register with a view module, as a report keyed src_<register>. Grants are applied by the caller (library) or by the list service (run). */
  private async sourceDefs(only?: string): Promise<(ReportDef & { module: string })[]> {
    const rows = await this.db.tx.$queryRaw<{ register_key: string; name_en: string; name_ar: string | null; module_key: string }[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key FROM register_definitions
      WHERE is_active AND enabled AND kind = 'register' ${only ? Prisma.sql`AND register_key = ${only}` : Prisma.empty} ORDER BY sort_order, register_key`);
    return rows.map((r) => ({ key: `${SOURCE_PREFIX}${r.register_key}`, register: r.register_key, module: r.module_key, group: 'sources' as const, title_en: r.name_en, title_ar: r.name_ar ?? r.name_en, group_by: 'state' as const, default_view: 'table' as const }));
  }

  /** A ready report of the catalogue, or a data source report (src_<register>) when that register is enabled; undefined otherwise. */
  async defOf(key: string): Promise<ReportDef | undefined> {
    const ready = reportByKey(key);
    if (ready) return ready;
    const reg = sourceRegisterOf(key);
    if (!reg) return undefined;
    const d = (await this.sourceDefs(reg))[0];
    if (!d) return undefined;
    const { module: _m, ...def } = d;
    void _m;
    return def;
  }

  private async moduleOf(keys: string[]): Promise<Map<string, string>> {
    const rows = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>(Prisma.sql`
      SELECT register_key, module_key FROM register_definitions WHERE register_key = ANY(${keys}::text[])`);
    return new Map(rows.map((r) => [r.register_key, r.module_key]));
  }
}
