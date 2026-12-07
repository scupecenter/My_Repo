import { Injectable } from "@nestjs/common";
import { Prisma } from '../generated/prisma/client';
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { registersOpenPutSchema } from "./registers-open.schema";

interface CfgJson {
  idle_days: number;
  due_fields: Record<string, string | null>;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  registers: unknown[];
}

/**
 * L4 (contract 0.15.891): the two rules of the card "Open work in every register" (setting dashboard.registers_open): the days after which a waiting record is idle,
 * and per register the date field that makes a waiting record overdue. Reads need dashboard.view. The write goes through admin_save_registers_open
 * (admin.settings edit for all regions, reason, If-Match, audited). The card itself reads the same function.
 */
@Injectable()
export class RegistersOpenService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: CfgJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, idle_days: j.idle_days, due_fields: j.due_fields, registers: j.registers, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/dashboard/registers-open */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>`SELECT registers_open_cfg_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/dashboard/registers-open */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(registersOpenPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>(Prisma.sql`
      SELECT admin_save_registers_open(${b.idle_days}::int, ${JSON.stringify(b.due_fields)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
