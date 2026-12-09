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
 * G-16 (contract 0.15.3640, migration 3640): warehouse stock follows the site handover. Setting warehouse.handover_close (off by default), written through
 * admin_save_warehouse_handover_close (admin.settings edit, reason, If-Match, audited). The closing (issued, returned, adjusted, used, variance) is derived and read only; nothing is
 * written to a movement or a register. Reads need the Warehouse module view; the rows follow the regions of the caller.
 */
const putSchema = z.object({
  enabled: z.boolean(), task: z.string().trim().min(1).max(41), tolerance: z.number().min(0).max(999999.999),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface HandoverCloseState {
  enabled: boolean; task: string; tolerance: number; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class HandoverCloseService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async getState(auth: AuthContext): Promise<HandoverCloseState> {
    await this.access.requireModuleView(auth, "warehouse");
    return (await this.db.tx.$queryRaw<{ r: HandoverCloseState }[]>(Prisma.sql`SELECT warehouse_handover_close_state() AS r`))[0]!.r;
  }

  async setState(_auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<HandoverCloseState> {
    await this.access.requireAdmin("admin.settings", "edit");
    const etag = parseIfMatch(ifMatch);
    const { reason, ...body } = parse(putSchema, raw);
    return (await this.db.tx.$queryRaw<{ r: HandoverCloseState }[]>(
      Prisma.sql`SELECT admin_save_warehouse_handover_close(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  /** GET /warehouse/handover-close?site_id= */
  async closing(auth: AuthContext, siteId: string | undefined) {
    await this.access.requireModuleView(auth, "warehouse");
    if (siteId !== undefined && !UUID.test(siteId)) throw problems.validation([{ path: "/site_id", code: "invalid", message: "site_id is an id." }]);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT warehouse_handover_close(${siteId ?? null}::uuid, 500::int) AS r`))[0]!.r;
  }
}
