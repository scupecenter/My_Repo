import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";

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
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async setting(): Promise<SettingJson> {
    const r = await this.door.queryRows<{ j: SettingJson }[]>(Prisma.sql`SELECT po_receipt_check_json() AS j`);
    return r[0]!.j;
  }

  /** What the screens need (any signed-in user): the switch. No secret. */
  async publicView() {
    const j = await this.setting();
    return { enabled: j.enabled };
  }

  private async dto(j: SettingJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.door.queryRows<{ display_name: string }[]>(Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "" };
    }
    return { enabled: j.enabled, version: j.version, updated_at: j.updated_at, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the receipt check." });
  }

  async getSettings() {
    await this.requireSystemAdmin();
    return this.dto(await this.setting());
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const r = await this.door.queryRows<{ j: SettingJson }[]>(Prisma.sql`
      SELECT admin_save_po_receipt_check(${JSON.stringify({ enabled: b.enabled })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
