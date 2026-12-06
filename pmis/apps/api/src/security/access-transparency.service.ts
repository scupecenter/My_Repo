import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const reason = z.string().trim().min(3).max(900);
export const VIEW_LOG_TYPES = ['staff', 'site', 'audit'] as const;
const putBody = z.object({ entity_types: z.array(z.enum(VIEW_LOG_TYPES)).max(VIEW_LOG_TYPES.length), reason }).strict();
const explainQuery = z.object({ user_id: uuidSchema, module: z.string().trim().min(1).max(100), action: z.string().trim().min(1).max(40) }).strict();
const censusSettingsBody = z.object({
  enabled: z.boolean(), export_enabled: z.boolean(), dormancy_days: z.number().int().min(7).max(365),
  include_guests: z.boolean(), include_service_identities: z.boolean(), include_support_grants: z.boolean(),
  max_rows: z.number().int().min(50).max(5000), reason,
}).strict();
const censusQuery = z.object({
  status: z.string().trim().min(1).max(40).optional(),
  kind: z.enum(['person', 'guest', 'break_glass', 'service_token', 'support_grant']).optional(),
  dormant_only: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
}).strict();
const censusExportBody = z.object({ format: z.enum(['json', 'csv']), reason }).strict();

export interface IdentityCensusSettingsDto {
  enabled: boolean; export_enabled: boolean; dormancy_days: number;
  include_guests: boolean; include_service_identities: boolean; include_support_grants: boolean;
  max_rows: number; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number; can_edit: boolean;
}

export interface ViewLogSettingsDto {
  entity_types: string[]; allowed_types: string[];
  updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

/**
 * Access transparency (migration 0899, N-092 read-only part): why-can-see (access_explain), the access review (access_review)
 * and the who-viewed log (security.view_log + log_record_view + security_view_log). Read-only: nothing here changes a grant;
 * the only write is a record_view audit row, and only for entity types a System Admin turned on. View-as is separate work.
 */
@Injectable()
export class AccessTransparencyService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  /** GET /settings/access-explanation?user_id&module&action: the sources that grant (module, action) to the user. Self or System Admin (the database checks). */
  async explain(raw: unknown) {
    const q = parse(explainQuery, raw);
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT access_explain(${q.user_id}::uuid, ${q.module}::text, ${q.action}::"PermissionAction") AS r`);
    return rows[0]!.r;
  }

  /** GET /settings/access-review?module: every active user with at least one action in the module. System Admin only (the database checks). */
  async review(module: string) {
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT access_review(${module}::text) AS r`);
    return rows[0]!.r;
  }

  async getViewLogSettings(): Promise<ViewLogSettingsDto> {
    const rows = await this.db.tx.$queryRaw<{ r: ViewLogSettingsDto }[]>(Prisma.sql`SELECT view_log_settings_state() AS r`);
    return rows[0]!.r;
  }

  async setViewLogSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ViewLogSettingsDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: ViewLogSettingsDto }[]>(Prisma.sql`SELECT admin_set_view_log(${b.entity_types}::text[], ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** GET /settings/view-log?entity_type&limit: the recent who-viewed rows. System Admin only (the database checks). */
  async viewLog(entityType: string | undefined, limit: number | undefined) {
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT security_view_log(${entityType ?? null}::text, ${limit ?? null}::int) AS r`);
    return rows[0]!.r;
  }

  async getIdentityCensusSettings(): Promise<IdentityCensusSettingsDto> {
    const rows = await this.db.tx.$queryRaw<{ r: IdentityCensusSettingsDto }[]>(Prisma.sql`SELECT identity_census_settings_state() AS r`);
    return rows[0]!.r;
  }

  async setIdentityCensusSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<IdentityCensusSettingsDto> {
    const { reason: why, ...cfg } = parse(censusSettingsBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: IdentityCensusSettingsDto }[]>(
      Prisma.sql`SELECT admin_set_identity_census(${JSON.stringify(cfg)}::jsonb, ${why}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** Unified identity inventory in every status, with dormancy and permission summaries. System Admin only (database checks). */
  async identityCensus(raw: unknown) {
    const q = parse(censusQuery, raw ?? {});
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT identity_census(${q.status ?? null}::text, ${q.kind ?? null}::text, ${q.dormant_only === 'true'}::boolean, ${q.limit ?? null}::int) AS r`);
    return rows[0]!.r;
  }

  /** Audited export; the database refuses unless census and export are both enabled in Settings. */
  async exportIdentityCensus(auth: AuthContext, raw: unknown) {
    const b = parse(censusExportBody, raw);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT identity_census_export(${b.reason}::text, ${b.format}::text) AS r`);
    return rows[0]!.r;
  }

  /** Record a sensitive read; the database writes the row only when the entity type is configured on. Never throws the read away. */
  async logView(entityType: string, entityId: string, siteId: string | null = null, regionId: number | null = null): Promise<void> {
    await this.db.tx.$executeRaw(Prisma.sql`SELECT log_record_view(${entityType}::text, ${entityId}::text, ${siteId}::uuid, ${regionId}::int)`);
  }
}
