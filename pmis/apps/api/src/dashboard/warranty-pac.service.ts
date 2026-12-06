import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

/**
 * G-13 (contract 0.15.3610, migration 3610): the warranty counter of a site starts on its PAC date. Setting warranty.pac_auto (off by default), written through
 * admin_save_warranty_pac_auto (admin.settings edit, reason, If-Match, audited). The counters are derived and read only: nothing is written to a register, a record of the
 * Warranty / DLP register wins over the derived dates (manual override kept). Reads need the Warranty / DLP module view; the rows follow the regions of the caller.
 */
const code = z.string().trim().min(1).max(41);
const putSchema = z.object({
  enabled: z.boolean(), lead_days: z.number().int().min(0).max(999),
  tasks: z.record(z.string().trim().min(1).max(80), z.object({ pac: code, fac: code.nullable().optional() }).strict()).refine((o) => Object.keys(o).length >= 1 && Object.keys(o).length <= 10),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WarrantyPacState {
  enabled: boolean; lead_days: number; tasks: Record<string, { pac: string; fac: string | null }>; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class WarrantyPacService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async getState(auth: AuthContext): Promise<WarrantyPacState> {
    await this.access.requireModuleView(auth, "warranty_dlp");
    return (await this.db.tx.$queryRaw<{ r: WarrantyPacState }[]>(Prisma.sql`SELECT warranty_pac_state() AS r`))[0]!.r;
  }

  async setState(_auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WarrantyPacState> {
    await this.access.requireAdmin("admin.settings", "edit");
    const etag = parseIfMatch(ifMatch);
    const { reason, ...body } = parse(putSchema, raw);
    const tasks = Object.fromEntries(Object.entries(body.tasks).map(([k, v]) => [k, { pac: v.pac, fac: v.fac ?? null }]));
    return (await this.db.tx.$queryRaw<{ r: WarrantyPacState }[]>(
      Prisma.sql`SELECT admin_save_warranty_pac_auto(${JSON.stringify({ enabled: body.enabled, lead_days: body.lead_days, tasks })}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  /** GET /warranty-dlp/pac-counters?site_id= */
  async counters(auth: AuthContext, siteId: string | undefined) {
    await this.access.requireModuleView(auth, "warranty_dlp");
    if (siteId !== undefined && !UUID.test(siteId)) throw problems.validation([{ path: "/site_id", code: "invalid", message: "site_id is an id." }]);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT warranty_pac_counters(${siteId ?? null}::uuid, 500::int) AS r`))[0]!.r;
  }
}
