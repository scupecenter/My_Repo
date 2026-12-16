import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse } from "../common/zod";
import { DbCallService } from "../db/db-call.service";

const putSettings = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean() }).strict();

interface SettingJson { enabled: boolean; version: number; updated_at: string | null; updated_by: string | null }

/**
 * WH-2 (migration 1484, contract 0.15.1484): goods receipt checked against the Procurement order. A draft: the switch is off by default. The count itself is an ordinary adjustment movement
 * (POST /warehouse/movements, record_type 'adj'), so this service stores and decides nothing but the setting. The database enforces who may change it
 * (System Admin, reason, step-up, If-Match, audit).
 */
@Injectable()
export class PoReceiptCheckService {
  constructor(
    private readonly dbCall: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async setting(auth: AuthContext): Promise<SettingJson> {
    return this.dbCall.call<SettingJson>(auth, Prisma.sql`SELECT po_receipt_check_json() AS r`);
  }

  /** What the screens need (any signed-in user): the switch. No secret. */
  async publicView(auth: AuthContext) {
    const j = await this.setting(auth);
    return { enabled: j.enabled };
  }

  private async dto(auth: AuthContext, j: SettingJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const name = await this.dbCall.call<string | null>(auth, Prisma.sql`SELECT (SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid) AS r`);
      updated_by = { id: j.updated_by, display_name: name ?? "" };
    }
    return { enabled: j.enabled, version: j.version, updated_at: j.updated_at, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the receipt check." });
  }

  async getSettings(auth: AuthContext) {
    await this.requireSystemAdmin();
    return this.dto(auth, await this.setting(auth));
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const j = await this.dbCall.call<SettingJson>(auth, Prisma.sql`
      SELECT admin_save_po_receipt_check(${JSON.stringify({ enabled: b.enabled })}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
    return this.dto(auth, j);
  }
}
