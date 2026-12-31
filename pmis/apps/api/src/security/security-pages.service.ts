import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { parseScanReport } from './information-security'; // FEAT-23

const putBody = z.object({
  allowed_role_ids: z.array(z.string().uuid()).max(200),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface SecurityPagesAccessDto {
  may_view: boolean;
}

export interface SecurityRoleAccessDto {
  roles: { id: string; code: string; name_en: string; name_ar: string | null; allowed: boolean }[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * N-050 (migration 0893): the security settings pages open only for a System Admin, a settings editor, or a holder of an
 * allowed role (the setting security.settings_roles, empty by default). The database checks again in
 * app_may_view_security_settings and admin_set_security_settings_roles; a bug here cannot widen anyone's rights.
 */
@Injectable()
export class SecurityPagesService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  /** GET /settings/security-pages-access: may_view only, for every signed-in user (the web hides the Security tab on it). */
  async access(): Promise<SecurityPagesAccessDto> {
    const rows = await this.db.tx.$queryRaw<{ j: SecurityPagesAccessDto }[]>(Prisma.sql`SELECT security_pages_access() AS j`);
    return rows[0]!.j;
  }

  /** GET /settings/security-role-access: the configuration screen (admin read; the database refuses everyone else). */
  async get(): Promise<SecurityRoleAccessDto> {
    const rows = await this.db.tx.$queryRaw<{ j: SecurityRoleAccessDto }[]>(Prisma.sql`SELECT security_settings_roles_state() AS j`);
    return rows[0]!.j;
  }

  /** PUT /settings/security-role-access (System Admin only, step-up, If-Match, reason, audited in the database). */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SecurityRoleAccessDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ j: SecurityRoleAccessDto }[]>(
      Prisma.sql`SELECT admin_set_security_settings_roles(${b.allowed_role_ids}::uuid[], ${b.reason}::text, ${etag}::int) AS j`);
    return rows[0]!.j;
  }

  // ---- FEAT-23: information assets, vulnerabilities, control evidence ----
  private ismsBody(raw: unknown): [Record<string, unknown>, string] {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) })
      .passthrough(), raw) as Record<string, unknown>;
    const { reason, ...payload } = b;
    return [payload, String(reason)];
  }
  private async ismsCall(sql: Prisma.Sql): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
    return rows[0]!.j;
  }
  async ismsDashboard(): Promise<unknown> {
    return this.ismsCall(Prisma.sql`SELECT isms_dashboard_json() AS j`);
  }
  async ismsSave(kind: string, raw: unknown): Promise<unknown> {
    const [payload, reason] = this.ismsBody(raw);
    const fn = { 'information-assets': 'information_asset_save',
      controls: 'security_control_save' }[kind];
    if (!fn) throw new Error('Unknown ISMS register.');
    return this.ismsCall(Prisma.sql`SELECT ${Prisma.raw(fn)}(
      ${JSON.stringify(payload)}::jsonb, ${reason}::text) AS j`);
  }
  async ismsImport(raw: unknown): Promise<unknown> {
    const [payload, reason] = this.ismsBody(raw);
    const format = (['json', 'csv', 'sarif'].includes(String(payload.format))
      ? String(payload.format) : 'json') as 'json' | 'csv' | 'sarif';
    const items = parseScanReport(format, String(payload.content ?? '[]'),
      String(payload.source ?? 'scan'));
    const body = { source: String(payload.source ?? 'scan'), format, items };
    return this.ismsCall(Prisma.sql`SELECT vulnerability_import(
      ${JSON.stringify(body)}::jsonb, ${reason}::text) AS j`);
  }
  async ismsVerify(id: string, raw: unknown): Promise<unknown> {
    const [payload, reason] = this.ismsBody(raw);
    return this.ismsCall(Prisma.sql`SELECT vulnerability_verify(
      ${id}::uuid, ${JSON.stringify(payload)}::jsonb, ${reason}::text) AS j`);
  }
  async ismsRefreshEvidence(raw: unknown): Promise<unknown> {
    const [, reason] = this.ismsBody(raw);
    return this.ismsCall(Prisma.sql`
      SELECT security_control_evidence_refresh(${reason}::text) AS j`);
  }
}
