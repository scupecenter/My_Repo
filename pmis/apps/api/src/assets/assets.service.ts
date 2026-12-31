import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { calendarDate, parse, uuidSchema } from '../common/zod';
import {
  auditExcelSurface, authorizeExcelSurface, createExcelWorkbook,
  loadExcelWorkbook, writeExcelWorkbookBuffer,
} from '../excel/excel-gateway';
import type { UploadedFile } from '../imports/upload.interceptor';
import { DbDoorService } from '../platform/db-door';
import { ASSET_EXCEL_COLUMNS, ASSET_STATUSES, assetTransitionAllowed } from './assets.rules';

export const ASSETS_XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const optDate = calendarDate.nullable().optional();
const optUuid = uuidSchema.nullable().optional();
const optText = (max: number) => z.string().trim().max(max).nullable().optional();
const money = z.number().finite().min(0).max(999999999999999).nullable().optional();
const reason = z.string().trim().min(3).max(1000);

const assetBodySchema = z.object({
  id: optUuid,
  version: z.number().int().min(1).nullable().optional(),
  code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).optional(),
  asset_ref: optText(120),
  site_id: optUuid,
  site_ref: optText(120),
  project_id: optUuid,
  parent_asset_id: optUuid,
  item_id: optUuid,
  warehouse_serial_id: optUuid,
  serial_no: optText(120),
  asset_kind: optText(60),
  asset_class: optText(60),
  criticality: z.enum(['low', 'medium', 'high', 'critical']).nullable().optional(),
  title_en: z.string().trim().min(1).max(200).optional(),
  title_ar: optText(200),
  manufacturer: optText(120),
  model: optText(120),
  firmware: optText(60),
  installed_date: optDate,
  commissioned_at: optDate,
  warranty_start: optDate,
  warranty_end: optDate,
  maintenance_interval_days: z.number().int().min(1).max(3650).nullable().optional(),
  last_maintenance_date: optDate,
  condition: z.enum(['good', 'fair', 'poor', 'failed']).nullable().optional(),
  replacement_due: optDate,
  owner_id: optUuid,
  status: z.enum(ASSET_STATUSES).optional(),
  purchase_cost: money,
  currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  cost_source_ref: optText(200),
  contract_record_id: optUuid,
  contractor_record_id: optUuid,
  useful_life_months: z.number().int().min(1).max(1200).nullable().optional(),
  salvage_value: money,
  quantity: z.number().finite().positive().max(999999999).nullable().optional(),
  custody: z.enum(['warehouse', 'project', 'om', 'contractor']).nullable().optional(),
  custom: z.record(z.string(), z.unknown()).nullable().optional(),
}).strict();

const saveSchema = z.object({ asset: assetBodySchema, reason }).strict();
const transitionSchema = z.object({
  to_status: z.enum(ASSET_STATUSES),
  reason,
  commissioned_at: optDate,
  installed_date: optDate,
  disposal_method: optText(60),
  condition: z.enum(['good', 'fair', 'poor', 'failed']).nullable().optional(),
  custody: z.enum(['warehouse', 'project', 'om', 'contractor']).nullable().optional(),
}).strict();
const settingsSchema = z.object({
  key: z.enum(['assets.register', 'assets.auto_create', 'assets.pm', 'assets.decommission']),
  settings: z.record(z.string(), z.unknown()),
  reason,
  version: z.number().int().nullable().optional(),
}).strict();
const pmPlanSchema = z.object({
  plan: z.object({
    id: optUuid,
    version: z.number().int().min(1).nullable().optional(),
    code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).optional(),
    title_en: z.string().trim().min(1).max(200).optional(),
    title_ar: optText(200),
    site_id: optUuid,
    region_id: z.number().int().nullable().optional(),
    asset_id: optUuid,
    asset_class: optText(60),
    is_template: z.boolean().optional(),
    template_id: optUuid,
    trigger_kind: z.enum(['calendar', 'meter']).optional(),
    interval_days: z.number().int().min(1).max(3650).nullable().optional(),
    meter_metric: optText(60),
    meter_threshold: z.number().finite().positive().nullable().optional(),
    schedule_mode: z.enum(['completion', 'fixed']).optional(),
    next_due_at: optDate,
    status: z.enum(['active', 'paused', 'done', 'cancelled']).optional(),
  }).strict(),
  reason,
}).strict();
const pmCompleteSchema = z.object({
  reason,
  done_on: optDate,
  condition: z.enum(['good', 'fair', 'poor', 'failed']).nullable().optional(),
  meter_value: z.number().finite().nullable().optional(),
  schedule_mode: z.enum(['completion', 'fixed']).optional(),
}).strict();
const meterSchema = z.object({
  metric: z.string().trim().min(1).max(60),
  value: z.number().finite(),
  reason,
}).strict();
const disposalProposeSchema = z.object({
  asset_id: uuidSchema,
  code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).optional(),
  method: z.enum(['sale', 'scrap', 'return_to_supplier', 'write_off', 'transfer', 'other']).optional(),
  reason,
}).strict();
const disposalDecideSchema = z.object({
  action: z.enum(['approve', 'reject', 'close']),
  reason,
  method: z.enum(['sale', 'scrap', 'return_to_supplier', 'write_off', 'transfer', 'other']).optional(),
  certificate_ref: optText(200),
  proceeds: money,
  currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
}).strict();

function invalid(detail: string, path: string): never {
  throw new ProblemException(422, 'validation_failed', {
    detail, errors: [{ path, code: 'invalid', message: detail }],
  });
}

/**
 * Asset register (999611): REL-14 CRUD over asset_lifecycle, REL-15
 * reconciliation, REL-16 asset PM and REL-24 disposal. Every read and write
 * goes through a SECURITY DEFINER door that repeats the assets grant, the
 * settings switch and the region/project scope in SQL; this service adds
 * shape validation and the transition pre-check (422, never a database
 * error) and owns the Excel template / import / export surface.
 */
@Injectable()
export class AssetsService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
  ) {}

  private async requireGrant(
    auth: AuthContext,
    action: 'view' | 'create' | 'edit' | 'approve' | 'import' | 'export',
  ): Promise<void> {
    if (action === 'view') {
      await this.access.requireModuleView(auth, 'assets');
      return;
    }
    if (!(await this.access.hasGrant(auth, 'assets', action))) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: `You need ${action} on assets.`,
      });
    }
  }

  private assertUuid(id: string): void {
    if (!uuidSchema.safeParse(id).success) invalid('Use a UUID.', '/id');
  }

  private one(sql: Prisma.Sql): Promise<unknown> {
    return this.door.callJSavepoint('asset_door', sql);
  }

  async settingsState(auth: AuthContext) {
    await this.requireGrant(auth, 'view');
    return this.one(Prisma.sql`SELECT assets_settings_state() AS j`);
  }

  async saveSettings(auth: AuthContext, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    const b = parse(settingsSchema, raw);
    const allowed: Record<string, string[]> = {
      'assets.register': ['enabled', 'warranty_alert_days', 'maintenance_alert_days'],
      'assets.auto_create': ['enabled', 'dlp_months', 'groups'],
      'assets.pm': ['enabled', 'next_due_mode'],
      'assets.decommission': ['enabled', 'min_age_years', 'cost_ratio', 'committee_id', 'presenter_id'],
    };
    const fields = allowed[b.key]!;
    if (Object.keys(b.settings).some((k) => !fields.includes(k))
      || typeof b.settings.enabled !== 'boolean'
      || (b.key === 'assets.pm' && b.settings.next_due_mode !== undefined
        && !['completion', 'fixed'].includes(String(b.settings.next_due_mode)))) {
      invalid('A known assets settings key, its known fields and an enabled flag.', '/settings');
    }
    // Declared in settings_registry (999611); written through the one
    // settings engine door with the merged document, never a per-key door.
    const state = await this.settingsState(auth) as Record<string, Record<string, unknown>>;
    const slot = b.key.replace('assets.', '');
    const merged = { ...(state[slot] ?? {}), ...b.settings };
    await this.one(Prisma.sql`SELECT admin_save_setting(${b.key}::text, 'global'::text,
      NULL::text, NULL::uuid, NULL::text, ${JSON.stringify(merged)}::jsonb,
      ${b.reason}::text, ${b.version ?? null}::int) AS j`);
    return this.settingsState(auth);
  }

  async list(auth: AuthContext, filters: Record<string, string | undefined>) {
    await this.requireGrant(auth, 'view');
    const clean: Record<string, unknown> = {};
    for (const k of ['status', 'asset_class', 'site_id', 'project_id', 'search'] as const) {
      if (filters[k]) clean[k] = filters[k];
    }
    if (clean.site_id) this.assertUuid(String(clean.site_id));
    if (clean.project_id) this.assertUuid(String(clean.project_id));
    const limit = filters.limit === undefined ? undefined : Number(filters.limit);
    const offset = filters.offset === undefined ? undefined : Number(filters.offset);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 500)) {
      invalid('Use a limit from 1 to 500.', '/limit');
    }
    if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) {
      invalid('Use an offset of 0 or more.', '/offset');
    }
    if (limit !== undefined) clean.limit = limit;
    if (offset !== undefined) clean.offset = offset;
    return this.one(Prisma.sql`SELECT asset_list_json(${JSON.stringify(clean)}::jsonb) AS j`);
  }

  async get(auth: AuthContext, id: string) {
    await this.requireGrant(auth, 'view');
    this.assertUuid(id);
    return this.one(Prisma.sql`SELECT asset_get_json(${id}::uuid) AS j`);
  }

  async create(auth: AuthContext, raw: unknown) {
    await this.requireGrant(auth, 'create');
    const b = parse(saveSchema, raw);
    if (b.asset.id) invalid('A new asset has no id; use PATCH to edit.', '/asset/id');
    if (!b.asset.code || !b.asset.title_en) {
      invalid('A code and an English title are required.', '/asset/code');
    }
    return this.one(Prisma.sql`SELECT asset_save_json(
      ${JSON.stringify(b.asset)}::jsonb, ${b.reason}::text) AS j`);
  }

  async patch(auth: AuthContext, id: string, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    this.assertUuid(id);
    const b = parse(saveSchema, raw);
    return this.one(Prisma.sql`SELECT asset_save_json(
      ${JSON.stringify({ ...b.asset, id })}::jsonb, ${b.reason}::text) AS j`);
  }

  async transition(auth: AuthContext, id: string, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    this.assertUuid(id);
    const b = parse(transitionSchema, raw);
    const current = (await this.get(auth, id)) as { status?: string } | null;
    const from = current?.status ?? '';
    if (!assetTransitionAllowed(from, b.to_status)) {
      invalid(`An asset cannot move from ${from} to ${b.to_status}.`, '/to_status');
    }
    const { to_status, reason: why, ...extra } = b;
    return this.one(Prisma.sql`SELECT asset_transition_json(
      ${id}::uuid, ${to_status}::text, ${why}::text,
      ${JSON.stringify(extra)}::jsonb) AS j`);
  }

  async tree(auth: AuthContext, root?: string) {
    await this.requireGrant(auth, 'view');
    if (root) this.assertUuid(root);
    return this.one(Prisma.sql`SELECT asset_tree_json(${root ?? null}::uuid) AS j`);
  }

  async history(auth: AuthContext, id: string) {
    await this.requireGrant(auth, 'view');
    this.assertUuid(id);
    return this.one(Prisma.sql`SELECT asset_history_json(${id}::uuid) AS j`);
  }

  async reconcile(auth: AuthContext) {
    await this.requireGrant(auth, 'view');
    return this.one(Prisma.sql`SELECT asset_reconcile_json() AS j`);
  }

  async pmPlans(auth: AuthContext, assetId?: string) {
    await this.requireGrant(auth, 'view');
    if (assetId) this.assertUuid(assetId);
    return this.one(Prisma.sql`SELECT asset_pm_plans_json(${assetId ?? null}::uuid) AS j`);
  }

  async savePmPlan(auth: AuthContext, raw: unknown) {
    const b = parse(pmPlanSchema, raw);
    await this.requireGrant(auth, b.plan.id ? 'edit' : 'create');
    return this.one(Prisma.sql`SELECT asset_pm_plan_save_json(
      ${JSON.stringify(b.plan)}::jsonb, ${b.reason}::text) AS j`);
  }

  async completePmPlan(auth: AuthContext, id: string, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    this.assertUuid(id);
    const b = parse(pmCompleteSchema, raw);
    const { reason: why, ...body } = b;
    return this.one(Prisma.sql`SELECT asset_pm_complete_json(
      ${id}::uuid, ${JSON.stringify(body)}::jsonb, ${why}::text) AS j`);
  }

  async meterReading(auth: AuthContext, id: string, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    this.assertUuid(id);
    const b = parse(meterSchema, raw);
    return this.one(Prisma.sql`SELECT asset_meter_reading_json(
      ${id}::uuid, ${b.metric}::text, ${b.value}::numeric, ${b.reason}::text) AS j`);
  }

  async disposalList(auth: AuthContext) {
    await this.requireGrant(auth, 'view');
    return this.one(Prisma.sql`SELECT asset_disposal_list_json() AS j`);
  }

  async proposeDisposal(auth: AuthContext, raw: unknown) {
    await this.requireGrant(auth, 'create');
    const b = parse(disposalProposeSchema, raw);
    return this.one(Prisma.sql`SELECT asset_disposal_propose_json(
      ${b.asset_id}::uuid,
      ${JSON.stringify({ code: b.code, method: b.method })}::jsonb,
      ${b.reason}::text) AS j`);
  }

  async decideDisposal(auth: AuthContext, id: string, raw: unknown) {
    await this.requireGrant(auth, 'approve');
    this.assertUuid(id);
    const b = parse(disposalDecideSchema, raw);
    const { action, reason: why, ...body } = b;
    return this.one(Prisma.sql`SELECT asset_disposal_decide_json(
      ${id}::uuid, ${action}::text, ${JSON.stringify(body)}::jsonb, ${why}::text) AS j`);
  }


  // ---- FEAT-16: asset health, risk and multi-year renewal plan ----
  async assetHealth(auth: AuthContext) {
    await this.requireGrant(auth, 'view');
    return this.one(Prisma.sql`SELECT asset_health_dashboard_json() AS j`);
  }
  async assetHealthRun(auth: AuthContext, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    return this.one(Prisma.sql`SELECT asset_health_run(${b.reason}::text) AS j`);
  }
  async assetHealthModelSave(auth: AuthContext, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) })
      .passthrough(), raw) as Record<string, unknown>;
    const { reason, ...payload } = b;
    return this.one(Prisma.sql`SELECT asset_health_model_save(
      ${JSON.stringify(payload)}::jsonb, ${String(reason)}::text) AS j`);
  }
  async assetReplacementCostSave(auth: AuthContext, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) })
      .passthrough(), raw) as Record<string, unknown>;
    const { reason, ...payload } = b;
    return this.one(Prisma.sql`SELECT asset_replacement_cost_save(
      ${JSON.stringify(payload)}::jsonb, ${String(reason)}::text) AS j`);
  }
  async renewalPlanBuild(auth: AuthContext, raw: unknown) {
    await this.requireGrant(auth, 'create');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) })
      .passthrough(), raw) as Record<string, unknown>;
    const { reason, ...payload } = b;
    return this.one(Prisma.sql`SELECT renewal_plan_build(
      ${JSON.stringify(payload)}::jsonb, ${String(reason)}::text) AS j`);
  }
  async renewalPlanSimulate(auth: AuthContext, id: string, raw: unknown) {
    await this.requireGrant(auth, 'edit');
    this.assertUuid(id);
    const b = parse(z.object({
      budget_limit: z.number().min(0).optional(),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    return this.one(Prisma.sql`SELECT renewal_plan_simulate(
      ${id}::uuid, ${b.budget_limit ?? null}::numeric, ${b.reason}::text) AS j`);
  }
  async renewalPlanApprove(auth: AuthContext, id: string, raw: unknown) {
    await this.requireGrant(auth, 'approve');
    this.assertUuid(id);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    return this.one(Prisma.sql`SELECT renewal_plan_approve(
      ${id}::uuid, ${b.reason}::text) AS j`);
  }

  /** Excel template: the import headers with one example row, identity row first. */
  async template(auth: AuthContext): Promise<{ buffer: Buffer; fileName: string }> {
    await authorizeExcelSurface(this.access, auth, 'assets-register-template');
    const wb = createExcelWorkbook('assets-register-template');
    wb.creator = 'Workspace';
    const ws = wb.addWorksheet('Assets');
    ws.addRow(['asset-register-template', '999611']);
    const head = ws.addRow([...ASSET_EXCEL_COLUMNS]);
    head.font = { bold: true };
    ws.addRow([
      'GEN-001', 'Generator 500 kVA', 'مولد 500 ك.ف.أ', 'generator', 'PWR', 'high',
      'SITE-001', 'SN-0001', 'Maker', 'Model', '', 'planned',
      '', '', '', '', 90, '', 'good', '', 250000, 'LYD', '', 180, 10000, 1, 'project',
    ]);
    const buffer = await writeExcelWorkbookBuffer('assets-register-template', wb);
    await auditExcelSurface(this.door, 'assets-register-template', 'produced', { kind: 'template' }, buffer);
    return { buffer, fileName: 'asset-register-template.xlsx' };
  }

  async exportWorkbook(
    auth: AuthContext,
    filters: Record<string, string | undefined>,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    await authorizeExcelSurface(this.access, auth, 'assets-register-export');
    await this.requireGrant(auth, 'export');
    const clean: Record<string, unknown> = {};
    for (const k of ['status', 'asset_class', 'site_id', 'search'] as const) {
      if (filters[k]) clean[k] = filters[k];
    }
    const data = (await this.one(
      Prisma.sql`SELECT asset_export_json(${JSON.stringify(clean)}::jsonb) AS j`,
    )) as { items?: Record<string, unknown>[] } | null;
    const wb = createExcelWorkbook('assets-register-export');
    wb.creator = 'Workspace';
    const ws = wb.addWorksheet('Assets');
    ws.addRow(['asset-register-template', '999611']);
    const head = ws.addRow([...ASSET_EXCEL_COLUMNS]);
    head.font = { bold: true };
    for (const item of data?.items ?? []) {
      ws.addRow(ASSET_EXCEL_COLUMNS.map((c) => {
        const v = c === 'site_ref' ? (item.site_code ?? item.site_ref) : item[c];
        return v === null || v === undefined ? '' : (v as string | number);
      }));
    }
    const buffer = await writeExcelWorkbookBuffer('assets-register-export', wb);
    await auditExcelSurface(this.door, 'assets-register-export', 'produced',
      { kind: 'export', rows: data?.items?.length ?? 0 }, buffer);
    return { buffer, fileName: 'asset-register.xlsx' };
  }

  /** Import a filled template: identity row, header row, then asset rows. */
  async importWorkbook(auth: AuthContext, file: UploadedFile | undefined, rawReason: unknown) {
    await authorizeExcelSurface(this.access, auth, 'assets-register-import');
    await this.requireGrant(auth, 'import');
    const why = parse(z.object({ reason }).strict(), { reason: rawReason }).reason;
    if (!file) invalid('Choose the filled asset template file.', '/file');
    const wb = await loadExcelWorkbook('assets-register-import', file!.buffer, {
      fileName: file!.originalname,
    });
    const ws = wb.getWorksheet('Assets') ?? wb.worksheets[0];
    if (!ws) invalid('The workbook has no Assets sheet.', '/file');
    const rows: Record<string, unknown>[] = [];
    let headers: string[] = [];
    ws!.eachRow({ includeEmpty: false }, (row, n) => {
      const values = row.values.slice(1).map((v) => (v === undefined ? null : v));
      if (n === 1) {
        if (values[0] !== 'asset-register-template') {
          invalid('This is not the asset register template; download it first.', '/file');
        }
        return;
      }
      if (n === 2) {
        headers = values.map((v) => String(v ?? '').trim());
        return;
      }
      const out: Record<string, unknown> = {};
      headers.forEach((h, i) => {
        const v = values[i];
        if (h && v !== null && v !== '') out[h] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
      });
      if (Object.keys(out).length > 0) rows.push(out);
    });
    if (rows.length === 0) invalid('The template has no asset rows.', '/file');
    if (rows.length > 1000) invalid('Up to 1000 asset rows per import.', '/file');
    const result = await this.one(Prisma.sql`SELECT asset_import_json(
      ${JSON.stringify(rows)}::jsonb, ${why}::text) AS j`);
    await auditExcelSurface(this.door, 'assets-register-import', 'accepted',
      { kind: 'import', rows: rows.length }, file!.buffer);
    return result;
  }
}
