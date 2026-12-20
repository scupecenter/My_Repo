import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import type { AuthContext } from "../auth/auth.types";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbCallService } from "../db/db-call.service";
import { mfaGlobalDeleteSchema, mfaGlobalPutSchema } from "./mfa-global.schema";

export interface MfaGlobalAuditEntry {
  at: string;
  actor: { id: string; display_name: string; employee_id: string | null } | null;
  before: { require_mfa: boolean } | null;
  after: { require_mfa: boolean } | null;
  reason: string | null;
}

export interface MfaGlobalDto {
  enabled: boolean;
  /** True once an administrator has changed the switch (the 0142 seed row has no updated_by). */
  is_set: boolean;
  /** Per-user MFA exemptions in force (0142): the switch does not cancel them, and they do not cancel the switch. */
  exemptions_in_force: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
  /** The last 20 changes from either MFA screen, newest first. */
  audit_trail: MfaGlobalAuditEntry[];
}

/**
 * Audit gap P10 (Q621; migration 9633, contract 0.15.9633): the admin door for the global MFA switch
 * (setting require_mfa, seeded by 0142). Reads need admin.settings view on a security settings page; the write
 * goes through admin_set_require_mfa (admin.settings edit for all regions, reason, step-up, If-Match, change-only),
 * which delegates the write to the settings engine's one write door admin_save_setting (9640) — the same door the
 * registry card in Settings > Security > Passkeys writes through (9642), audited setting_update. One writer only. Deleting the setting
 * (DELETE, reason, step-up, If-Match) goes through the engine's one delete door admin_delete_setting (9640), audited setting_delete, and
 * the key falls back to its registry default (false, the safe default). Off by default; turning it on does not enrol anyone and never touches MFA enforced
 * by Entra Conditional Access — auth_mfa_required keeps reading the key and skipping exempted users.
 */
@Injectable()
export class MfaGlobalService {
  constructor(
    private readonly dbCall: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async one(auth: AuthContext, sql: Prisma.Sql): Promise<MfaGlobalDto> {
    return this.dbCall.call<MfaGlobalDto>(auth, sql);
  }

  /** GET /settings/security-mfa */
  async get(auth: AuthContext): Promise<MfaGlobalDto> {
    await this.access.requireSecuritySettingsView();
    await this.access.requireAdmin("admin.settings", "view");
    return this.one(auth, Prisma.sql`SELECT mfa_global_state() AS r`);
  }

  /** PUT /settings/security-mfa */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<MfaGlobalDto> {
    const b = parse(mfaGlobalPutSchema, raw);
    await this.access.requireSecuritySettingsView();
    await this.access.requireAdmin("admin.settings", "edit");
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(auth, Prisma.sql`SELECT admin_set_require_mfa(${b.enabled}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
  }

  /** DELETE /settings/security-mfa: delete the setting; the safe default (off) applies again. */
  async delete(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<MfaGlobalDto> {
    const b = parse(mfaGlobalDeleteSchema, raw);
    await this.access.requireSecuritySettingsView();
    await this.access.requireAdmin("admin.settings", "edit");
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(auth, Prisma.sql`SELECT admin_delete_require_mfa(${b.reason}::text, ${etag}::int) AS r`);
  }
}
