import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { SyslogService } from '../auth/syslog.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { runTemplateImport, type ImportProfile } from '../imports/import-runner';
import { importMaxRows, type UploadedFile } from '../templates/upload.interceptor';

type Json = Record<string, unknown>;
const text = (n: number) => z.string().trim().max(n);
const STATUS = z.enum(['not_started', 'in_progress', 'approved']);
const itemsBody = z.object({
  reason: z.string().trim().min(3).max(1000),
  items: z.array(z.object({
    code: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/), label_en: text(80).min(1), label_ar: text(80).nullable().optional(), required_for: z.array(z.string().max(40)).max(20).optional(),
    is_active: z.boolean().optional(),
  }).strict()).max(40),
}).strict();
const setBody = z.object({ status: STATUS, note: text(1000).nullable().optional() }).strict();
const bulkBody = z.object({ party_ids: z.array(z.string()).min(1).max(200), item: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/), status: STATUS, note: text(1000).nullable().optional() }).strict();

/** The template kinds of the Companies proposal K4 and the template each one is read from. */
export const COMPANY_TEMPLATES: Record<string, string> = {
  'TPL-COMPANY-CONTACTS': 'company_contacts',
  'TPL-COMPANY-DOCUMENTS': 'company_documents',
  'TPL-COMPANY-ONBOARDING': 'company_onboarding',
};

/**
 * Companies proposal K4 (migration 0746): the onboarding checklist of a company (items in Settings, a status per company and item, one bulk change for the list)
 * and the import of the three company templates. Read: the Contractors or Procurement screens. Write: an editor of Contractors or Procurement. Items: Settings
 * (admin.settings). The import goes through the doors of K3 (contacts, documents) and of the checklist, so validation and audit are the ones of the screens.
 */
@Injectable()
export class CompanyOnboardingService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly syslog: SyslogService) {}

  private async door(sql: Prisma.Sql): Promise<unknown> {
    await this.db.tx.$executeRaw`SAVEPOINT company_onb`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT company_onb`;
      return rows[0]?.r ?? null;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT company_onb`;
      throw p;
    }
  }

  private async canRead(auth: AuthContext) { await this.access.requireAnyModuleView(auth, ['contractors', 'procurement']); }
  private async canWrite() {
    for (const m of ['contractors', 'procurement']) {
      const r = await this.access.regions(m, 'edit');
      if (r === null || r.length > 0) return;
    }
    throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot edit companies.' });
  }
  private id(v: string) {
    if (!uuidSchema.safeParse(v).success) throw problems.notFound();
    return v;
  }

  // ----------------------------------------------------------------------------------------------------------------- settings
  async items(auth: AuthContext): Promise<Json> {
    await this.access.requireModuleView(auth, 'admin.settings');
    return (await this.door(Prisma.sql`SELECT company_onboarding_items_json() AS r`)) as Json;
  }

  async saveItems(ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(itemsBody, raw);
    const v = ifMatch === undefined || ifMatch.trim() === '' ? null : parseIfMatch(ifMatch);
    return (await this.door(Prisma.sql`SELECT admin_save_company_onboarding_items(${JSON.stringify(b.items)}::jsonb, ${b.reason}::text, ${v}::int) AS r`)) as Json;
  }

  // ----------------------------------------------------------------------------------------------------------------- checklist
  async checklist(auth: AuthContext, party: string) {
    await this.canRead(auth);
    return { items: await this.door(Prisma.sql`SELECT company_onboarding_json(${this.id(party)}::uuid) AS r`) };
  }

  async overview(auth: AuthContext) {
    await this.canRead(auth);
    return { items: await this.door(Prisma.sql`SELECT company_onboarding_overview() AS r`) };
  }

  async setStatus(party: string, item: string, raw: unknown): Promise<Json> {
    await this.canWrite();
    const b = parse(setBody, raw);
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(item)) throw problems.notFound();
    const r = await this.door(Prisma.sql`SELECT company_onboarding_set(${this.id(party)}::uuid, ${item}::text, ${b.status}::text, ${b.note ?? null}::text) AS r`);
    return r as Json;
  }

  async bulk(raw: unknown): Promise<Json> {
    await this.canWrite();
    const b = parse(bulkBody, raw);
    const ids = b.party_ids.map((p) => this.id(p));
    return (await this.door(Prisma.sql`SELECT company_onboarding_bulk(${ids}::uuid[], ${b.item}::text, ${b.status}::text, ${b.note ?? null}::text) AS r`)) as Json;
  }

  // ----------------------------------------------------------------------------------------------------------------- export rows (the filled copy)
  async exportRows(kind: string, parties: string[] | null): Promise<Record<string, unknown>[]> {
    const rows = await this.door(Prisma.sql`SELECT company_export_rows(${kind}::text, ${parties}::uuid[]) AS r`);
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]).slice(0, importMaxRows()) : [];
  }

  // ----------------------------------------------------------------------------------------------------------------- POST /companies/import
  /** The xlsx of one of the three company templates (TPL-COMPANY-CONTACTS, -DOCUMENTS, -ONBOARDING), applied at once; one refused row refuses the file. */
  async importTemplate(auth: AuthContext, file: UploadedFile | undefined, requestId: string | undefined): Promise<Json> {
    await this.canWrite();
    const profile: ImportProfile<Json, CompanyImportOut> = {
      source: 'company-import',
      label: 'company import',
      messages: {
        fileRequired: 'Send the filled company template as the form field "file".',
        guardFallback: 'The file is not accepted: upload a company template (.xlsx).',
        tplMissing: 'This file is not a GSDN Workspace template: the hidden _tpl sheet is missing. Download the template from the Data hub.',
        wrongTemplate: (id) => `This file is not a company template; it names ${id || 'no template'}.`,
        unknownOrInactive: 'This template is not in use.',
        outdated: (v, cur, id) => `This file was made from version ${v} of ${id}; the current version is ${cur}. Download the template again.`,
        tooManyRows: (max) => `At most ${max} rows per file.`,
        noRows: 'The Data sheet has no row.',
      },
      dateCells: true,
      accepts: (id) => Boolean(COMPANY_TEMPLATES[id]),
      parseRow: (cells, line, cols) => {
        const row: Json = { line };
        cols.forEach((c, i) => { row[c.code ?? ''] = cells[i]; });
        return row;
      },
      apply: async (rows, meta) => {
        const kind = COMPANY_TEMPLATES[meta.template_id];
        const m = { file_name: meta.file_name, template_version: meta.template_version };
        return (await this.door(Prisma.sql`SELECT company_import_rows(${kind}::text, ${JSON.stringify(rows)}::jsonb, ${JSON.stringify(m)}::jsonb) AS r`)) as CompanyImportOut;
      },
      successMessage: 'company template imported',
      successContext: (out, m) => ({ import_id: out.id, ...out, template_id: m.template_id, version: m.version }),
    };
    const run = await runTemplateImport({ db: this.db, syslog: this.syslog }, profile, { file, userId: auth.user.id, requestId, ctx: undefined });
    return { ...run.out, template_id: run.templateId, template_version: run.version, source: 'template', file_name: run.fileName, status: 'applied' };
  }
}

interface CompanyImportOut { id: string; rows: number; added: number; updated: number; unchanged: number }
