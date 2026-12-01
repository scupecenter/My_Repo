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
import { PdfService, escapeHtml } from '../pdf/pdf.service';
import { CompanyScoreService } from './company-score.service';

const uuid = z.string().uuid();
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), reports: z.array(z.string().max(60)).max(20), text_enabled: z.boolean().optional(), pdf_enabled: z.boolean().optional(), max_attachment_kb: z.number().int().min(100).max(10240).optional() }).strict();
const sendSchema = z.object({ party_id: uuid, report: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/), contact_ids: z.array(uuid).min(1).max(10), format: z.enum(['text', 'pdf']).default('text') }).strict();
const sendBody = sendSchema.extend({ confirm: z.literal(true) }).strict();

interface SettingJson { enabled: boolean; reports: string[]; text_enabled: boolean; pdf_enabled: boolean; max_attachment_kb: number; catalogue: string[]; version: number; updated_at: string | null; updated_by: string | null }
interface Option { id: string; name: string; role: string | null; email: string; is_primary: boolean }
interface Built { subject: string; body: string; pdf?: { filename: string; buffer: Buffer } }

/**
 * m166 (migration 1113, contract 0.15.1113): send a report to the contacts of a company. Reuses: company_contacts (recipients, by id only), the mail door with the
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
    return { enabled: j.enabled, reports: j.reports, text_enabled: j.text_enabled, pdf_enabled: j.pdf_enabled, max_attachment_kb: j.max_attachment_kb, catalogue: j.catalogue, version: j.version, updated_at: j.updated_at, updated_by };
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
      SELECT admin_save_report_contacts(${JSON.stringify({ enabled: b.enabled, reports: b.reports, ...(b.text_enabled === undefined ? {} : { text_enabled: b.text_enabled }), ...(b.pdf_enabled === undefined ? {} : { pdf_enabled: b.pdf_enabled }), ...(b.max_attachment_kb === undefined ? {} : { max_attachment_kb: b.max_attachment_kb }) })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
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
    if (!s.enabled) return { enabled: false, reports: [] as string[], text_enabled: s.text_enabled, pdf_enabled: false, pdf_available: false, max_attachment_kb: s.max_attachment_kb, contacts: [] as Option[] };
    const r = await this.db.tx.$queryRaw<{ j: Option[] }[]>(Prisma.sql`SELECT report_contact_options(${party}::uuid) AS j`);
    return { enabled: true, reports: s.reports, text_enabled: s.text_enabled, pdf_enabled: s.pdf_enabled, pdf_available: this.pdf.available(), max_attachment_kb: s.max_attachment_kb, contacts: r[0]!.j };
  }

  /** The text of a report, built from what the sender can read now. A new report is one entry here and one code in report_contact_catalogue(). */
  private async build(auth: AuthContext, report: string, party: string, format: 'text' | 'pdf'): Promise<Built> {
    const s = await this.setting();
    if (format === 'text' && !s.text_enabled) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/format', code: 'format_off', message: 'The text form is switched off in Settings.' }] });
    if (format === 'pdf') {
      if (!s.pdf_enabled) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/format', code: 'format_off', message: 'The PDF form is switched off in Settings.' }] });
      if (!this.pdf.available()) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/format', code: 'pdf_unavailable', message: 'The PDF engine is not installed on the server.' }] });
    }
    if (report === 'company_score') {
      const one = await this.score.one(auth, party);
      const f = (one.factors as { factor: string; label_en?: string; value: number | null; weight: number }[]).filter((x) => x.weight > 0);
      const lines = f.map((x) => `- ${x.label_en ?? x.factor}: ${x.value === null ? 'not enough data' : `${x.value} / 100`}`);
      const asOf = String(one.as_of).slice(0, 10);
      if (format === 'pdf') {
        const rows = f.map((x) => `<tr><td>${escapeHtml(x.label_en ?? x.factor)}</td><td>${x.value === null ? 'not enough data' : `${escapeHtml(x.value)} / 100`}</td></tr>`).join('');
        const html = `<style>body{font-family:sans-serif;font-size:11pt}h1{font-size:16pt}table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:4px 8px;text-align:start}th{background:#eee}</style><h1>Performance report: ${escapeHtml(one.name)}</h1><p>As of ${escapeHtml(asOf)}</p><p>Overall score: <b>${one.total === null ? 'not enough data yet' : `${escapeHtml(one.total)} / 100`}</b></p><table><thead><tr><th>Factor</th><th>Value</th></tr></thead><tbody>${rows}</tbody></table>`;
        const buffer = await this.pdf.renderHtml(html, { orientation: 'portrait', title: `Performance report ${asOf}` });
        return { subject: `Performance report: ${one.name}`.slice(0, 200), body: [`Performance report for ${one.name}, as of ${asOf}.`, 'The report is attached as a PDF file.', '', 'Sent from Telecom Site Delivery Workspace.'].join('\n'), pdf: { filename: 'performance-report.pdf', buffer } };
      }
      return {
        subject: `Performance report: ${one.name}`.slice(0, 200),
        body: [`Performance report for ${one.name}`, `As of ${String(one.as_of).slice(0, 10)}`, '', `Overall score: ${one.total === null ? 'not enough data yet' : `${one.total} / 100`}`, '', ...lines, '', 'Sent from Telecom Site Delivery Workspace.'].join('\n'),
      };
    }
    throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/report', code: 'unknown_report', message: 'Not a report that can be sent.' }] });
  }

  /** POST /reports/company-contacts/preview: the exact subject, text and addresses that a send would use. Sends nothing. */
  async preview(auth: AuthContext, raw: unknown) {
    const b = parse(sendSchema, raw);
    await this.requireOn(b.report);
    const opts = await this.db.tx.$queryRaw<{ j: Option[] }[]>(Prisma.sql`SELECT report_contact_options(${b.party_id}::uuid) AS j`);
    const chosen = opts[0]!.j.filter((o) => b.contact_ids.includes(o.id));
    if (chosen.length !== new Set(b.contact_ids).size) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/contact_ids', code: 'contact_not_allowed', message: 'Each contact must be an active contact of this company with an email.' }] });
    const built = await this.build(auth, b.report, b.party_id, b.format);
    return { subject: built.subject, body: built.body, format: b.format, attachment: built.pdf ? { filename: built.pdf.filename, size_bytes: built.pdf.buffer.length } : null, recipients: chosen.map((o) => ({ id: o.id, name: o.name, email: o.email })) };
  }

  /** POST /reports/company-contacts/send: needs confirm true. The database checks the right, the switch, the recipients, the mail policy and writes the audit. */
  async send(auth: AuthContext, raw: unknown) {
    const b = parse(sendBody, raw);
    await this.requireOn(b.report);
    const built = await this.build(auth, b.report, b.party_id, b.format);
    const r = await this.db.tx.$queryRaw<{ j: { sent: number; results: unknown[] } }[]>(Prisma.sql`
      SELECT report_contact_send(${b.party_id}::uuid, ${b.contact_ids}::uuid[], ${b.report}::text, ${built.subject}::text, ${built.body}::text,
        ${built.pdf?.filename ?? null}::text, ${built.pdf?.buffer ?? null}::bytea) AS j`);
    return r[0]!.j;
  }

  /** POST /reports/company-contacts/preview-file: the PDF a send would attach (same checks as the preview). Sends nothing. */
  async previewFile(auth: AuthContext, raw: unknown): Promise<{ filename: string; buffer: Buffer }> {
    const b = parse(sendSchema, raw);
    await this.requireOn(b.report);
    if (b.format !== 'pdf') throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/format', code: 'invalid', message: 'Only the PDF form has a file.' }] });
    const opts = await this.db.tx.$queryRaw<{ j: Option[] }[]>(Prisma.sql`SELECT report_contact_options(${b.party_id}::uuid) AS j`);
    if (opts[0]!.j.filter((o) => b.contact_ids.includes(o.id)).length !== new Set(b.contact_ids).size) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/contact_ids', code: 'contact_not_allowed', message: 'Each contact must be an active contact of this company with an email.' }] });
    const built = await this.build(auth, b.report, b.party_id, 'pdf');
    return built.pdf!;
  }
}
