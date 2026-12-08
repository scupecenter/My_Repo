import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { WeeklyPackService } from '../exports/weekly-pack.service';
import { PdfService, escapeHtml } from '../pdf/pdf.service';
import { CompanyScoreService } from './company-score.service';

const uuid = z.string().uuid();
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), reports: z.array(z.string().max(60)).max(20), text_enabled: z.boolean().optional(), attachments_enabled: z.boolean().optional(), allowed_types: z.array(z.string().max(10)).max(30).optional(), allow_upload: z.boolean().optional(), allow_executables: z.boolean().optional(), max_attachment_kb: z.number().int().min(100).max(10240).optional(), figures_in_body: z.boolean().optional() }).strict();
const sendSchema = z.object({ party_id: uuid, report: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/), contact_ids: z.array(uuid).min(1).max(10), format: z.enum(['text', 'pdf', 'xlsx', 'upload']).default('text') }).strict();
const sendBody = sendSchema.extend({ confirm: z.literal(true) }).strict();

/** A multipart request carries every field as a string: contact_ids is a JSON list and confirm is the word true. A JSON request passes through unchanged. */
function fromForm(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const o = { ...(raw as Record<string, unknown>) };
  if (typeof o.contact_ids === 'string') { try { o.contact_ids = JSON.parse(o.contact_ids); } catch { o.contact_ids = []; } }
  if (o.confirm === 'true') o.confirm = true;
  return o;
}
export interface UploadedBlob { originalname: string; buffer: Buffer; size: number }

interface SettingJson { enabled: boolean; reports: string[]; text_enabled: boolean; attachments_enabled: boolean; allowed_types: string[]; allow_upload: boolean; allow_executables: boolean; max_attachment_kb: number; figures_in_body: boolean; file_types: Record<string, string>; catalogue: string[]; version: number; updated_at: string | null; updated_by: string | null }
interface Option { id: string; name: string; role: string | null; email: string; is_primary: boolean }
/** P-L25: the type of a preview comes from the bytes of the file, never from its name, and only these two types are allowed. */
export const PREVIEW_MIME_ALLOWLIST = ['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] as const;
export function previewMime(buf: Buffer): (typeof PREVIEW_MIME_ALLOWLIST)[number] | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return null;
}

interface Built { subject: string; body: string; file?: { filename: string; buffer: Buffer; source: 'generated' | 'upload' } }

/**
 * m166 (migration 1873, contract 0.15.1873): send a report to the contacts of a company. Reuses: company_contacts (recipients, by id only), the mail door with the
 * Mail policy (kind report_company_contact, refused as an outside address unless the owner sets that kind to internal_external), the guarded setting pattern of
 * mail.policy, the audit log. The switch is off by default. The mail is plain text (the mail door carries no attachment): a summary of the report, built here from
 * what the sender can already read. Who may send (view and edit of Contractors, or System Admin), the switch, the recipients and the audit are decided by the database.
 */
@Injectable()
export class ReportContactsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly score: CompanyScoreService,
    private readonly pdf: PdfService,
    private readonly pack: WeeklyPackService,
  ) {}

  private async setting(): Promise<SettingJson> {
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>(Prisma.sql`SELECT report_contacts_json() AS j`);
    return r[0]!.j;
  }

  private async dto(j: SettingJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string }[]>(Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '' };
    }
    return { enabled: j.enabled, reports: j.reports, text_enabled: j.text_enabled, attachments_enabled: j.attachments_enabled, allowed_types: j.allowed_types, allow_upload: j.allow_upload, allow_executables: j.allow_executables, max_attachment_kb: j.max_attachment_kb, figures_in_body: j.figures_in_body, file_types: j.file_types, catalogue: j.catalogue, version: j.version, updated_at: j.updated_at, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the reports to company contacts.' });
  }

  /** GET /settings/report-contacts */
  async get() {
    await this.requireSystemAdmin();
    return this.dto(await this.setting());
  }

  /** PUT /settings/report-contacts */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>(Prisma.sql`
      SELECT admin_save_report_contacts(${JSON.stringify({ enabled: b.enabled, reports: b.reports, ...(b.text_enabled === undefined ? {} : { text_enabled: b.text_enabled }), ...(b.attachments_enabled === undefined ? {} : { attachments_enabled: b.attachments_enabled }), ...(b.allowed_types === undefined ? {} : { allowed_types: b.allowed_types }), ...(b.allow_upload === undefined ? {} : { allow_upload: b.allow_upload }), ...(b.allow_executables === undefined ? {} : { allow_executables: b.allow_executables }), ...(b.max_attachment_kb === undefined ? {} : { max_attachment_kb: b.max_attachment_kb }), ...(b.figures_in_body === undefined ? {} : { figures_in_body: b.figures_in_body }) })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** The switch must be on and the report allowed: 409 feature_off while off. */
  private async requireOn(report?: string): Promise<SettingJson> {
    const s = await this.setting();
    if (!s.enabled) throw new ProblemException(409, 'feature_off', { detail: 'Sending reports to company contacts is switched off in Settings.' });
    if (report !== undefined && !s.reports.includes(report)) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/report', code: 'not_allowed', message: 'This report may not be sent to contacts.' }] });
    return s;
  }

  /** GET /reports/company-contacts/options?party_id=...: what the picker offers. Needs the switch and the right. */
  async options(auth: AuthContext, q: Record<string, unknown>) {
    const party = parse(uuid, q.party_id);
    const s = await this.setting();
    if (!s.enabled) return { enabled: false, reports: [] as string[], text_enabled: s.text_enabled, attachments_enabled: false, allowed_types: [] as string[], allow_upload: false, pdf_available: false, max_attachment_kb: s.max_attachment_kb, contacts: [] as Option[] };
    const r = await this.db.tx.$queryRaw<{ j: Option[] }[]>(Prisma.sql`SELECT report_contact_options(${party}::uuid) AS j`);
    return { enabled: true, reports: s.reports, text_enabled: s.text_enabled, attachments_enabled: s.attachments_enabled, allowed_types: s.allowed_types, allow_upload: s.allow_upload && s.attachments_enabled, pdf_available: this.pdf.available(), max_attachment_kb: s.max_attachment_kb, contacts: r[0]!.j };
  }

  /** The text of a report, built from what the sender can read now. A new report is one entry here and one code in report_contact_catalogue(). */
  private async build(auth: AuthContext, report: string, party: string, format: 'text' | 'pdf' | 'xlsx' | 'upload', upload?: UploadedBlob): Promise<Built> {
    const s = await this.setting();
    const bad = (path: string, code: string, message: string) => new ProblemException(422, 'validation_failed', { errors: [{ path, code, message }] });
    if (format === 'text' && !s.text_enabled) throw bad('/format', 'format_off', 'The text form is switched off in Settings.');
    if (format !== 'text' && !s.attachments_enabled) throw bad('/format', 'attachments_off', 'Attachments are switched off in Settings.');
    if (format === 'upload') {
      if (!s.allow_upload) throw bad('/file', 'upload_off', 'Uploading a file is switched off in Settings.');
      if (!upload || !upload.buffer?.length) throw bad('/file', 'empty_file', 'Choose a file.');
    } else if (upload) throw bad('/file', 'invalid', 'A file is accepted only with the upload form.');
    if (format === 'pdf' && !this.pdf.available()) throw bad('/format', 'pdf_unavailable', 'The PDF engine is not installed on the server.');
    if (format === 'xlsx' && report !== 'weekly_pack') throw bad('/format', 'format_not_supported', 'This report has no workbook form.');
    const withFile = async (t: Built): Promise<Built> => {
      if (format !== 'upload') return t;
      return { ...t, file: { filename: upload!.originalname, buffer: upload!.buffer, source: 'upload' } };
    };
    if (report === 'company_score') {
      const one = await this.score.one(auth, party);
      const f = (one.factors as { factor: string; label_en?: string; value: number | null; weight: number }[]).filter((x) => x.weight > 0);
      const lines = f.map((x) => `- ${x.label_en ?? x.factor}: ${x.value === null ? 'not enough data' : `${x.value} / 100`}`);
      const asOf = String(one.as_of).slice(0, 10);
      if (format === 'pdf') {
        const rows = f.map((x) => `<tr><td>${escapeHtml(x.label_en ?? x.factor)}</td><td>${x.value === null ? 'not enough data' : `${escapeHtml(x.value)} / 100`}</td></tr>`).join('');
        const html = `<style>body{font-family:sans-serif;font-size:11pt}h1{font-size:16pt}table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:4px 8px;text-align:start}th{background:#eee}</style><h1>Performance report: ${escapeHtml(one.name)}</h1><p>As of ${escapeHtml(asOf)}</p><p>Overall score: <b>${one.total === null ? 'not enough data yet' : `${escapeHtml(one.total)} / 100`}</b></p><table><thead><tr><th>Factor</th><th>Value</th></tr></thead><tbody>${rows}</tbody></table>`;
        const buffer = await this.pdf.renderHtml(html, { orientation: 'portrait', title: `Performance report ${asOf}` });
        return { subject: `Performance report: ${one.name}`.slice(0, 200), body: [`Performance report for ${one.name}, as of ${asOf}.`, 'The report is attached as a PDF file.', '', 'Sent from Telecom Site Delivery Workspace.'].join('\n'), file: { filename: 'performance-report.pdf', buffer, source: 'generated' } };
      }
      return withFile({
        subject: `Performance report: ${one.name}`.slice(0, 200),
        body: s.figures_in_body
          ? [`Performance report for ${one.name}`, `As of ${String(one.as_of).slice(0, 10)}`, '', `Overall score: ${one.total === null ? 'not enough data yet' : `${one.total} / 100`}`, '', ...lines, '', 'Sent from Telecom Site Delivery Workspace.'].join('\n')
          : [`Performance report for ${one.name}, as of ${String(one.as_of).slice(0, 10)}.`, 'The score figures stay out of the mail (a System Admin can switch them on in Settings).', '', 'Sent from Telecom Site Delivery Workspace.'].join('\n'),
      });
    }
    if (report === 'weekly_pack') {
      // project-wide: not specific to the company. Built with the sender's own rights (the dashboard export right), like the export itself.
      const subject = 'Executive weekly pack';
      if (format === 'pdf' || format === 'xlsx') {
        const r = await this.pack.build(auth, format);
        const asOf = new Date().toISOString().slice(0, 10);
        return { subject, body: [`The executive weekly pack, as of ${asOf}.`, `The pack is attached as a ${format === 'pdf' ? 'PDF' : 'Excel'} file.`, '', 'Sent from Telecom Site Delivery Workspace.'].join('\n'), file: { filename: `weekly-pack-${asOf}.${format}`, buffer: r.buffer, source: 'generated' } };
      }
      const t = await this.pack.summaryText(auth);
      return withFile({ subject: `${subject}, ${t.asOf}`, body: (s.figures_in_body
        ? [`Executive weekly pack, as of ${t.asOf}`, '', t.text, '', 'Sent from Telecom Site Delivery Workspace.']
        : [`Executive weekly pack, as of ${t.asOf}.`, 'The figures stay out of the mail (a System Admin can switch them on in Settings).', '', 'Sent from Telecom Site Delivery Workspace.']).join('\n').slice(0, 19000) });
    }
    throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/report', code: 'unknown_report', message: 'Not a report that can be sent.' }] });
  }

  /** POST /reports/company-contacts/preview: the exact subject, text and addresses that a send would use. Sends nothing. */
  async preview(auth: AuthContext, raw: unknown, upload?: UploadedBlob) {
    const b = parse(sendSchema, fromForm(raw));
    await this.requireOn(b.report);
    const chosen = await this.chosen(b);
    const built = await this.build(auth, b.report, b.party_id, b.format, upload);
    await this.checkFile(built);
    return { subject: built.subject, body: built.body, format: b.format, attachment: built.file ? { filename: built.file.filename, size_bytes: built.file.buffer.length, source: built.file.source } : null, recipients: chosen.map((o) => ({ id: o.id, name: o.name, email: o.email })) };
  }

  private async chosen(b: { party_id: string; contact_ids: string[] }): Promise<Option[]> {
    const opts = await this.db.tx.$queryRaw<{ j: Option[] }[]>(Prisma.sql`SELECT report_contact_options(${b.party_id}::uuid) AS j`);
    const chosen = opts[0]!.j.filter((o) => b.contact_ids.includes(o.id));
    if (chosen.length !== new Set(b.contact_ids).size) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/contact_ids', code: 'contact_not_allowed', message: 'Each contact must be an active contact of this company with an email.' }] });
    return chosen;
  }

  /** The Settings check the database makes again at send time: a refusal here shows in the preview, before anything is sent. */
  private async checkFile(built: Built): Promise<void> {
    if (!built.file) return;
    const r = await this.db.tx.$queryRaw<{ c: string | null }[]>(Prisma.sql`SELECT report_contact_file_check(${built.file.filename}::text, ${built.file.buffer}::bytea, report_contacts_json()) AS c`);
    if (r[0]!.c) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/file', code: r[0]!.c, message: 'The file is not accepted by the Settings.' }] });
  }

  /** POST /reports/company-contacts/send: needs confirm true. The database checks the right, the switch, the recipients, the file, the mail policy and writes the audit. */
  async send(auth: AuthContext, raw: unknown, upload?: UploadedBlob) {
    const b = parse(sendBody, fromForm(raw));
    await this.requireOn(b.report);
    const built = await this.build(auth, b.report, b.party_id, b.format, upload);
    await this.checkFile(built);
    const r = await this.db.tx.$queryRaw<{ j: { sent: number; results: unknown[] } }[]>(Prisma.sql`
      SELECT report_contact_send(${b.party_id}::uuid, ${b.contact_ids}::uuid[], ${b.report}::text, ${built.subject}::text, ${built.body}::text,
        ${built.file?.filename ?? null}::text, ${built.file?.buffer ?? null}::bytea, ${built.file?.source ?? null}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /reports/company-contacts/preview-file: the generated file a send would attach (same checks as the preview). Sends nothing. */
  async previewFile(auth: AuthContext, raw: unknown): Promise<{ filename: string; buffer: Buffer; mime: string }> {
    const b = parse(sendSchema, fromForm(raw));
    await this.requireOn(b.report);
    if (b.format !== 'pdf' && b.format !== 'xlsx') throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/format', code: 'invalid', message: 'Only a generated form has a file to preview.' }] });
    await this.chosen(b);
    const built = await this.build(auth, b.report, b.party_id, b.format);
    await this.checkFile(built);
    const f = built.file!;
    const mime = previewMime(f.buffer);
    if (!mime) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/format', code: 'invalid', message: 'The generated file is not a PDF or an Excel workbook.' }] });
    return { ...f, mime };
  }
}
