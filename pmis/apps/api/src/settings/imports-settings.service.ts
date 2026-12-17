import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyExcelSecuritySettings, EXCEL_SECURITY_BOUNDS, type ExcelSecuritySettings } from '../imports/excel-security';
import { resolveUpdatedBy } from '../platform/rules-setting.service';
import { RefreshingSettingService } from '../platform/refreshing-setting.service';
import {
  ATTACHMENT_INTAKE_DEFAULTS, ATTACHMENT_SOURCES, applyAttachmentIntakeSettings,
  type AttachmentSource, type AttachmentSourcePolicy,
} from '../documents/attachment-intake';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), async_rows: z.number().int().min(10).max(500) }).strict();

const matchSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  auto: z.number().int().min(50).max(100),
  review: z.number().int().min(10).max(100),
  gap: z.number().int().min(0).max(50),
}).strict();

const mergeSchema = z.object({ reason: z.string().trim().min(3).max(1000), templates_owner: z.boolean() }).strict();

const matchTestSchema = z.object({ kind: z.enum(['site', 'contractor', 'user']), values: z.array(z.string().max(200)).min(1).max(50) }).strict();

interface MatchJson {
  auto: number;
  review: number;
  gap: number;
  defaults: { auto: number; review: number; gap: number };
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

const policySchema = z.object({ reason: z.string().trim().min(3).max(1000), policy: z.enum(['enforce', 'accept_incomplete']) }).strict();

interface PolicyJson {
  policy: 'enforce' | 'accept_incomplete';
  default_policy: string;
  policies: string[];
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

interface ImportsJson {
  async_rows: number;
  default_async_rows: number;
  min: number;
  max: number;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}


const numIn = (key: string) => z.number().int().min(EXCEL_SECURITY_BOUNDS[key]![0]).max(EXCEL_SECURITY_BOUNDS[key]![1]);
/** Item 8 (10910): the complete Excel security settings, bounds mirrored in the database door. */
const excelSecuritySchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  require_signed_template: z.boolean(),
  allow_legacy_unsigned: z.boolean(),
  accept_compatible_versions: z.boolean(),
  compatible_version_lag: numIn('compatible_version_lag'),
  max_file_bytes: numIn('max_file_bytes'),
  max_uncompressed_bytes: numIn('max_uncompressed_bytes'),
  max_entries: numIn('max_entries'),
  max_sheets: numIn('max_sheets'),
  max_rows_per_sheet: numIn('max_rows_per_sheet'),
  max_columns_per_sheet: numIn('max_columns_per_sheet'),
  max_cell_chars: numIn('max_cell_chars'),
  max_cells_total: numIn('max_cells_total'),
  worker_enabled: z.boolean(),
  worker_timeout_ms: numIn('worker_timeout_ms'),
  worker_cpu_ms: numIn('worker_cpu_ms'),
  worker_memory_mb: numIn('worker_memory_mb'),
  worker_rss_mb: numIn('worker_rss_mb'),
  worker_max_concurrent: numIn('worker_max_concurrent'),
  worker_queue_max: numIn('worker_queue_max'),
  worker_queue_timeout_ms: numIn('worker_queue_timeout_ms'),
  virus_scan_required: z.boolean(),
  scan_failure: z.enum(['fail_closed', 'fail_open']),
  rate_limit_per_minute: numIn('rate_limit_per_minute'),
  download_rate_limit_per_minute: numIn('download_rate_limit_per_minute'),
  retention_days: numIn('retention_days'),
  audit_rejections: z.boolean(),
  audit_acceptances: z.boolean(),
}).strict();

interface ExcelSecurityJson extends ExcelSecuritySettings {
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Imports (migration 0075, contract 0.14.6): `imports.async_rows`, the number of rows above which a send or a decision of a batch runs in the background.
 * Read by every signed-in user; changed by a System Admin or a delegate of `settings` edit for all regions, with a reason and If-Match, audited by the database
 * (admin_set_imports_async_rows, the rule of the calendar confirmation of 0072).
 */
@Injectable()
export class ImportsSettingsService implements OnModuleInit {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private refreshTimer: ReturnType<typeof setInterval> | undefined;

  /** The engine's process cache starts from the stored settings and re-reads them every 30 seconds, so a change saved on another instance applies here too. */
  async onModuleInit(): Promise<void> {
    const refresh = async () => {
      try {
        const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT excel_security_cfg() AS j`);
        if (r[0]) applyExcelSecuritySettings(r[0].j);
      } catch { /* before migration 10910 the defaults apply */ }
    };
    await refresh();
    this.refreshTimer = setInterval(() => { void refresh(); }, 30_000);
    this.refreshTimer.unref?.();
  }

  private who(id: string | null) {
    return resolveUpdatedBy(this.db, id);
  }

  private async policyDto(j: PolicyJson) {
    return { policy: j.policy, default_policy: j.default_policy, policies: j.policies, updated_at: j.updated_at, updated_by: await this.who(j.updated_by), version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/imports/upload-policy */
  async getPolicy() {
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`SELECT imports_upload_policy_json() AS j`);
    return this.policyDto(r[0]!.j);
  }

  /** PUT /settings/imports/upload-policy (D49 part 3, migration 0492) */
  async putPolicy(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(policySchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`SELECT admin_set_imports_upload_policy(${b.policy}::text, ${b.reason}::text, ${version}::int) AS j`);
    return this.policyDto(r[0]!.j);
  }

  private async dto(j: ImportsJson) {
    return { async_rows: j.async_rows, default_async_rows: j.default_async_rows, min: j.min, max: j.max, updated_at: j.updated_at, updated_by: await this.who(j.updated_by), version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/imports */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: ImportsJson }[]>(Prisma.sql`SELECT imports_async_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/imports */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ImportsJson }[]>(Prisma.sql`SELECT admin_set_imports_async_rows(${b.async_rows}::int, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  private async matchDto(j: MatchJson) {
    return { auto: j.auto, review: j.review, gap: j.gap, defaults: j.defaults, updated_at: j.updated_at, updated_by: await this.who(j.updated_by), version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/imports/match (DI-2, migration 0931): the score thresholds of the match engine. */
  async getMatch() {
    const r = await this.db.tx.$queryRaw<{ j: MatchJson }[]>(Prisma.sql`SELECT imports_match_json() AS j`);
    return this.matchDto(r[0]!.j);
  }

  /** PUT /settings/imports/match */
  async putMatch(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(matchSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: MatchJson }[]>(Prisma.sql`
      SELECT admin_set_imports_match(${b.auto}::int, ${b.review}::int, ${b.gap}::int, ${b.reason}::text, ${version}::int) AS j`);
    return this.matchDto(r[0]!.j);
  }

  /** POST /settings/imports/match/test: try up to 50 written names against the engine (templates edit for all regions). Writes nothing. */
  async testMatch(raw: unknown) {
    const b = parse(matchTestSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT data_match_test(${b.kind}::text, ${JSON.stringify(b.values)}::jsonb) AS j`);
    return r[0]!.j;
  }

  /** GET /settings/imports/merge (DI-5, migration 0935): whether a holder of templates edit may merge duplicate sites. */
  async getMerge() {
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number; updated_by: string | null } }[]>(Prisma.sql`SELECT imports_merge_json() AS j`);
    const j = r[0]!.j;
    return { ...j, updated_by: await this.who(j.updated_by) };
  }

  /** PUT /settings/imports/merge (9342, #3463: the change needs step-up; the DB raises step_up_required) */
  async putMerge(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(mergeSchema, raw);
    try {
      const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number; updated_by: string | null } }[]>(Prisma.sql`
        SELECT admin_set_imports_merge(${b.templates_owner}::boolean, ${b.reason}::text, ${version}::int) AS j`);
      const j = r[0]!.j;
      return { ...j, updated_by: await this.who(j.updated_by) };
    } catch (e) {
      const p = e instanceof ProblemException ? e : mapDbError(e);
      if (!p) throw e;
      if (p.code === 'step_up_required') {
        throw new ProblemException(401, 'step_up_required', { detail: 'Confirm your password to continue.', step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365' });
      }
      throw p;
    }
  }

  private async excelDto(j: ExcelSecurityJson) {
    applyExcelSecuritySettings(j);
    return { ...j, updated_by: await this.who(j.updated_by) };
  }

  /** GET /settings/imports/excel-security (10910) */
  async getExcelSecurity() {
    const r = await this.db.tx.$queryRaw<{ j: ExcelSecurityJson }[]>(Prisma.sql`SELECT excel_security_json() AS j`);
    return this.excelDto(r[0]!.j);
  }

  /** PUT /settings/imports/excel-security (10910): System Admin or settings-edit delegate, reason, If-Match, audited. */
  async putExcelSecurity(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...value } = parse(excelSecuritySchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ExcelSecurityJson }[]>(Prisma.sql`
      SELECT admin_set_excel_security(${JSON.stringify(value)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    return this.excelDto(r[0]!.j);
  }
}

type IntakeJson = Record<AttachmentSource, AttachmentSourcePolicy> & {
  version: number; updated_at: string | null; updated_by: string | null;
};

const attachmentSourcePolicy = z.object({
  enabled: z.boolean(),
  max_mb: z.number().int().min(1).max(200),
  formats: z.array(z.string().trim().min(1).max(10).regex(/^[a-z0-9]+$/)).max(30),
}).strict();

const attachmentPutSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  mail: attachmentSourcePolicy, jira: attachmentSourcePolicy, erp: attachmentSourcePolicy,
  calendar: attachmentSourcePolicy, esign: attachmentSourcePolicy, other: attachmentSourcePolicy,
}).strict();

/**
 * The attachment intake setting (file protection item 10): per external
 * source — mail, Jira, ERP, calendar, e-signature, other — whether its
 * attachments are accepted, the size limit and the format allowlist the
 * unified gate (attachment-intake.ts) enforces before ProtectedStorage.put.
 * Setting `intake.attachments`; the gate reads the refreshed cache.
 */
@Injectable()
export class AttachmentIntakeSettingsService extends RefreshingSettingService {
  constructor(db: DbService, private readonly access: AccessService) {
    super(db, 'AttachmentIntakeSettings');
  }

  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: IntakeJson }[]>`SELECT attachment_intake_json() AS j`;
      if (rows[0]) applyAttachmentIntakeSettings(rows[0].j as unknown as Record<string, unknown>);
    } catch (e) {
      this.warnKeep(e, 'the attachment intake setting');
    }
  }

  private async dto(c: IntakeJson) {
    return {
      ...Object.fromEntries(ATTACHMENT_SOURCES.map((s) => [s, c[s] ?? ATTACHMENT_INTAKE_DEFAULTS[s]])),
      version: c.version,
      updated_at: c.updated_at,
      updated_by: await this.updatedBy(c.updated_by),
      sources: [...ATTACHMENT_SOURCES],
    };
  }

  /** GET /settings/attachment-intake */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: IntakeJson }[]>`SELECT attachment_intake_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/attachment-intake */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...policies } = parse(attachmentPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: IntakeJson }[]>(Prisma.sql`
      SELECT admin_save_attachment_intake(${JSON.stringify(policies)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return this.dto(r[0]!.j);
  }
}
