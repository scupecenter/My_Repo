import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { safeLinkSchema } from '../common/safe-link';
import { DbDoorService } from '../platform/db-door';
import { parseDelimited, parseExtractedXlsxRows, parseJsonRows, type ParsedFile } from './client-setup-onboarding.parse';
import { runStagedImport } from '../imports/import-runner';
import { clientSetupImportProfile, type ClientSetupRunJson } from './client-setup-import.profile';
import { gateExcelUploadOrReject } from '../imports/excel-upload-gate';
import { SyslogService } from '../auth/syslog.service';
import { excelAuditContext, excelSecuritySettings } from '../imports/excel-security';
import { ExcelWorkerError, extractWorkbookInWorker } from '../imports/excel-worker';

const reason = z.string().trim().min(3).max(1000);
const entity = z.enum(['sites', 'users', 'companies', 'document_types']);

const migrationPutSchema = z.object({
  reason,
  enabled: z.boolean(),
  allowed_entities: z.array(entity).max(4),
  max_rows: z.number().int().min(0), // 0 = no row cap, no upper bound
  max_file_mb: z.number().int().min(1).max(50),
  duplicate_policy: z.enum(['skip', 'update', 'fail']),
  allow_update_existing: z.boolean(),
  require_reason: z.boolean(),
  allow_undo: z.boolean(),
  default_region_code: z.string().trim().min(1).max(60).nullable(),
  notify_on_complete: z.boolean(),
  // Owner decision 2027-01-02: free-header migration import is initial-setup only;
  // signed system templates (TPL-*) are the only recurring import path.
  initial_setup_complete: z.boolean().optional(),
}).strict();

const checklistPutSchema = z.object({
  reason,
  enabled: z.boolean(),
  require_owner: z.boolean(),
  require_evidence: z.boolean(),
  notify_overdue: z.boolean(),
  overdue_grace_days: z.number().int().min(0).max(365),
  allow_custom_steps: z.boolean(),
}).strict();

const runCreateSchema = z.object({
  entity,
  source_name: z.string().trim().max(200).default(''),
  file_name: z.string().trim().max(200).default(''),
  format: z.enum(['csv', 'tsv', 'json', 'xlsx']),
  content_text: z.string().max(60_000_000).optional(),
  content_base64: z.string().max(80_000_000).optional(),
  mapping: z.record(z.string().min(1).max(60), z.string().trim().min(1).max(200)),
  reason: z.string().trim().max(1000).optional(),
}).strict();

/** Initial-setup gate: once initial setup is marked complete, free-header migration import is closed. */
export function assertInitialSetupOpen(cfg: Record<string, unknown>): void {
  if (cfg['initial_setup_complete'] === true) {
    throw new ProblemException(403, 'action_forbidden', {
      detail: 'Client-setup migration import is for initial setup only and initial setup is complete. Use a signed system template (TPL-*) for recurring import.',
      commit: true,
    });
  }
}

const reasonSchema = z.object({ reason: z.string().trim().max(1000).optional() }).strict();

const checklistAddSchema = z.object({
  step_key: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/),
  title_en: z.string().trim().min(1).max(200),
  title_ar: z.string().trim().max(200).default(''),
  description_en: z.string().trim().max(1000).default(''),
  description_ar: z.string().trim().max(1000).default(''),
  // TEST2-20 (FE08): stored links are https or an internal path only, refused at save time.
  link: safeLinkSchema(500).default(''),
  sort_order: z.number().int().min(0).max(100000).default(100),
  reason,
}).strict();

const checklistPatchSchema = z.object({
  status: z.enum(['pending', 'in_progress', 'done', 'blocked', 'not_applicable']).optional(),
  owner_id: uuidSchema.nullable().optional(),
  due_date: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/).nullable().optional(),
  evidence_link: safeLinkSchema(1000).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  reason,
  version: z.number().int().min(1),
}).strict();

interface SettingsJson {
  [key: string]: unknown;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

interface RunJson {
  id: string;
  version: number;
  [key: string]: unknown;
}

/**
 * Settings > Client Setup (contract 0.15.10870, migration 10870): migration/import of the starting data of a new
 * client and the commercial checklist. Both sections are off by default. This layer only checks the admin right,
 * parses the uploaded file and shapes the answers; the client_setup_* database doors validate, stage, apply
 * (one savepoint per row), undo and audit.
 */
@Injectable()
export class ClientSetupOnboardingService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService, private readonly syslog: SyslogService) {}

  private async who(id: string | null) {
    if (!id) return null;
    const u = await this.door.doorRows<{ display_name: string; employee_id: string | null }>(
      Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${id}::uuid`);
    return { id, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
  }


  private async runDto(j: RunJson): Promise<RunJson> {
    return {
      ...j,
      created_by: await this.who((j['created_by'] as string | null) ?? null),
      applied_by: await this.who((j['applied_by'] as string | null) ?? null),
      undone_by: await this.who((j['undone_by'] as string | null) ?? null),
    };
  }

  private async checklistDto(j: unknown): Promise<unknown> {
    const body = j as { items?: Record<string, unknown>[] };
    if (!Array.isArray(body.items)) return j;
    const items = [];
    for (const item of body.items) {
      items.push({ ...item, completed_by: await this.who((item['completed_by'] as string | null) ?? null) });
    }
    return { ...body, items };
  }

  private async settingsDto(j: SettingsJson) {
    return { ...j, updated_by: await this.who(j.updated_by) };
  }

  private async settings(key: 'client.migration_import' | 'client.commercial_checklist'): Promise<SettingsJson> {
    return this.door.doorJ<SettingsJson>(Prisma.sql`SELECT client_setup_settings_json(${key}::text) AS j`);
  }

  private intQuery(q: Record<string, unknown>, name: string, fallback: number, max: number): number {
    const raw = q[name];
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'The request is not valid.',
        errors: [{ path: `/${name}`, code: 'invalid', message: 'A whole number.' }],
      });
    }
    return Math.min(n, max);
  }

  /** GET /settings/client-setup/migration-import */
  async getMigration() {
    await this.access.requireAdmin('settings', 'view');
    return this.settingsDto(await this.settings('client.migration_import'));
  }

  /** PUT /settings/client-setup/migration-import */
  async putMigration(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason: why, ...parsed } = parse(migrationPutSchema, raw);
    const current = await this.settings('client.migration_import');
    const value = { ...parsed, initial_setup_complete: parsed.initial_setup_complete ?? current['initial_setup_complete'] === true };
    const j = await this.door.doorJ<SettingsJson>(Prisma.sql`
      SELECT admin_set_client_setup_migration(${JSON.stringify(value)}::jsonb, ${why}::text, ${version}::int) AS j`);
    return this.settingsDto(j);
  }

  /** GET /settings/client-setup/migration-import/entities */
  async entities() {
    await this.access.requireAdmin('settings', 'view');
    const j = await this.door.doorJ<unknown>(Prisma.sql`SELECT client_setup_entities_json() AS j`);
    return j;
  }

  /** POST /settings/client-setup/migration-import/runs (201): parse the file, stage the preview, write no target rows. */
  async createRun(raw: unknown, userId = 'settings-admin'): Promise<RunJson> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(runCreateSchema, raw);
    if ((b.content_text === undefined) === (b.content_base64 === undefined)) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'Send exactly one of content_text and content_base64.',
        errors: [{ path: '/content_text', code: 'required', message: 'Send exactly one of content_text and content_base64.' }],
      });
    }
    const cfg = await this.settings('client.migration_import');
    try { assertInitialSetupOpen(cfg); } catch (e) {
      await this.syslog.write('warn', 'client setup migration import rejected: initial setup complete',
        { entity: b.entity, file_name: b.file_name.slice(0, 200) }, userId, undefined, 'client-setup-import');
      throw e;
    }
    const maxBytes = Number(cfg['max_file_mb'] ?? 10) * 1024 * 1024;
    let buf: Buffer;
    if (b.content_base64 !== undefined) {
      if (!/^[A-Za-z0-9+/=\s]+$/.test(b.content_base64)) {
        throw new ProblemException(422, 'validation_failed', {
          detail: 'content_base64 is not base64.',
          errors: [{ path: '/content_base64', code: 'invalid', message: 'Base64 content.' }],
        });
      }
      buf = Buffer.from(b.content_base64, 'base64');
    } else {
      buf = Buffer.from(b.content_text as string, 'utf8');
    }
    if (buf.length > maxBytes) {
      throw new ProblemException(413, 'file_too_large', { detail: `The file is larger than ${String(cfg['max_file_mb'])} MB.` });
    }
    if (b.format === 'xlsx' && b.content_base64 === undefined) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'An .xlsx file is sent as content_base64.',
        errors: [{ path: '/content_base64', code: 'required', message: 'An .xlsx file is sent as content_base64.' }],
      });
    }
    const maxRows = Number(cfg['max_rows'] ?? 0); // 0 = no row cap
    let parsed: ParsedFile;
    if (b.format === 'xlsx') {
      // Items 7+6+9: the migration file passes the same gate and isolated extraction as every Excel surface,
      // through the one refusal door: audit row first, then 429/503/422 with the true code.
      const reject = async (code: string, detail: string, gateCtx: Record<string, unknown> = {}): Promise<never> => {
        const audit = excelAuditContext('rejected',
          { reason: code, detail, file_name: (b.file_name || 'import.xlsx').slice(0, 200), size: buf.length, ...gateCtx });
        if (audit) await this.syslog.write('warn', `client setup migration import rejected: ${code}`, audit, userId, undefined, 'client-setup-import');
        throw new ProblemException(422, 'template_rejected', { detail, extra: { reason: code }, commit: true });
      };
      const verdict = await gateExcelUploadOrReject(buf, { userId, source: 'client-setup-migration' }, reject);
      const accepted = excelAuditContext('accepted',
        { scan_status: verdict.scan_status, file_name: (b.file_name || 'import.xlsx').slice(0, 200), size: buf.length });
      if (accepted) await this.syslog.write('info', 'client setup migration import accepted by the Excel gate', accepted, userId, undefined, 'client-setup-import');
      // Item 6: the one and only parse runs in the isolated reader; the rows below are read from
      // that extraction, never re-parsed in this process.
      try {
        const extracted = await extractWorkbookInWorker(buf, excelSecuritySettings(), {
          fileName: b.file_name || 'import.xlsx', reportFormulas: false, maxRow: maxRows > 0 ? maxRows + 2 : undefined,
        });
        parsed = parseExtractedXlsxRows(extracted.read, maxRows);
      } catch (e) {
        if (e instanceof ExcelWorkerError) {
          throw new ProblemException(422, 'file_rejected', { detail: e.code === 'parse' ? 'The file could not be read as a spreadsheet workbook.' : e.message });
        }
        throw e;
      }
    } else {
      parsed = b.format === 'json'
        ? parseJsonRows(buf.toString('utf8'))
        : parseDelimited(buf.toString('utf8'), b.format === 'tsv' ? '\t' : ',');
    }
    // Engine unification G (10900): the preview runs through the one import runner as the client_setup_migration
    // staging profile over the client_import_runs/rows staging tables; the door, rights and audit are unchanged.
    const profile = clientSetupImportProfile(this.door, {
      entity: b.entity, source_name: b.source_name, file_name: b.file_name, format: b.format,
      mapping: b.mapping, reason: b.reason ?? null, max_rows: maxRows,
    });
    const { run } = await runStagedImport(profile, parsed.rows, { apply: false });
    return this.runDto(run as RunJson);
  }

  /** GET /settings/client-setup/migration-import/runs */
  async listRuns(q: Record<string, unknown>) {
    await this.access.requireAdmin('settings', 'view');
    const limit = this.intQuery(q, 'limit', 50, 200);
    const offset = this.intQuery(q, 'offset', 0, 1_000_000);
    const j = await this.door.doorJ<{ items: RunJson[]; total: number }>(Prisma.sql`SELECT client_setup_runs_json(${limit}::int, ${offset}::int) AS j`);
    const items = [];
    for (const run of j.items ?? []) items.push(await this.runDto(run));
    return { ...j, items };
  }

  /** GET /settings/client-setup/migration-import/runs/{id} */
  async getRun(id: string, q: Record<string, unknown>): Promise<RunJson> {
    await this.access.requireAdmin('settings', 'view');
    const runId = parse(uuidSchema, id);
    const rowsLimit = this.intQuery(q, 'rows_limit', 200, 1000);
    const rowsOffset = this.intQuery(q, 'rows_offset', 0, 1_000_000);
    const rowStatus = typeof q['row_status'] === 'string' && q['row_status'] !== '' ? q['row_status'] : null;
    const j = await this.door.doorJ<RunJson>(Prisma.sql`
      SELECT client_setup_run_json(${runId}::uuid, ${rowsLimit}::int, ${rowsOffset}::int, ${rowStatus}::text) AS j`);
    return this.runDto(j);
  }

  /** POST /settings/client-setup/migration-import/runs/{id}/apply */
  async applyRun(id: string, ifMatch: string | undefined, raw: unknown): Promise<RunJson> {
    await this.access.requireAdmin('settings', 'edit');
    const runId = parse(uuidSchema, id);
    const version = parseIfMatch(ifMatch);
    const b = parse(reasonSchema, raw ?? {});
    assertInitialSetupOpen(await this.settings('client.migration_import'));
    const run: ClientSetupRunJson = { id: runId, version: version ?? 0 };
    const profile = clientSetupImportProfile(this.door,
      { entity: '', source_name: '', file_name: '', format: '', mapping: {}, reason: b.reason ?? null, max_rows: 0 },
      { version, reason: b.reason ?? null });
    await profile.apply(run);
    return this.runDto(run as RunJson);
  }

  /** POST /settings/client-setup/migration-import/runs/{id}/undo */
  async undoRun(id: string, raw: unknown): Promise<RunJson> {
    await this.access.requireAdmin('settings', 'edit');
    const runId = parse(uuidSchema, id);
    const b = parse(reasonSchema, raw ?? {});
    const run: ClientSetupRunJson = { id: runId, version: 0 };
    const profile = clientSetupImportProfile(this.door,
      { entity: '', source_name: '', file_name: '', format: '', mapping: {}, reason: b.reason ?? null, max_rows: 0 },
      { reason: b.reason ?? null });
    await profile.undo!(run);
    return this.runDto(run as RunJson);
  }

  /** GET /settings/client-setup/migration-import/runs/{id}/report.csv */
  async reportCsv(id: string): Promise<{ name: string; body: string }> {
    await this.access.requireAdmin('settings', 'view');
    const runId = parse(uuidSchema, id);
    const profile = clientSetupImportProfile(this.door,
      { entity: '', source_name: '', file_name: '', format: '', mapping: {}, reason: null, max_rows: 0 });
    return profile.report({ id: runId, version: 0 });
  }

  /** GET /settings/client-setup/commercial-checklist */
  async getChecklist() {
    await this.access.requireAdmin('settings', 'view');
    return this.settingsDto(await this.settings('client.commercial_checklist'));
  }

  /** PUT /settings/client-setup/commercial-checklist */
  async putChecklist(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason: why, ...value } = parse(checklistPutSchema, raw);
    const j = await this.door.doorJ<SettingsJson>(Prisma.sql`
      SELECT admin_set_client_setup_checklist(${JSON.stringify(value)}::jsonb, ${why}::text, ${version}::int) AS j`);
    return this.settingsDto(j);
  }

  /** GET /settings/client-setup/commercial-checklist/items */
  async checklistItems() {
    await this.access.requireAdmin('settings', 'view');
    const j = await this.door.doorJ<unknown>(Prisma.sql`SELECT client_setup_checklist_items_json() AS j`);
    return this.checklistDto(j);
  }

  /** POST /settings/client-setup/commercial-checklist/items */
  async addChecklistItem(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const { reason: why, ...item } = parse(checklistAddSchema, raw);
    const j = await this.door.doorJ<unknown>(Prisma.sql`
      SELECT client_setup_checklist_add(${JSON.stringify(item)}::jsonb, ${why}::text) AS j`);
    return this.checklistDto(j);
  }

  /** PATCH /settings/client-setup/commercial-checklist/items/{id} */
  async patchChecklistItem(id: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const itemId = parse(uuidSchema, id);
    const { reason: why, version, ...patch } = parse(checklistPatchSchema, raw);
    const j = await this.door.doorJ<unknown>(Prisma.sql`
      SELECT client_setup_checklist_patch(${itemId}::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text, ${version}::int) AS j`);
    return this.checklistDto(j);
  }

  /** POST /settings/client-setup/commercial-checklist/reset */
  async resetChecklist(raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(z.object({ reason }).strict(), raw ?? {});
    const j = await this.door.doorJ<unknown>(Prisma.sql`SELECT client_setup_checklist_reset(${b.reason}::text) AS j`);
    return this.checklistDto(j);
  }
}
