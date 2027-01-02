import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { pmoTypeSaveSchema } from "./pmo-type.schema";
import type { PmoGovernance, PmoType } from "./pmo-type";

/**
 * PMO-13 (decision PMO-D01): the PMO type setting. The type is a setting — supportive, controlling,
 * directive or strategic, starting in controlling — that changes governance behavior only (who approves,
 * whether compliance is mandatory, whether the office manages directly). Every feature and every setting
 * stays available in every type, and switching the type loses nothing. Reads and writes need
 * admin.settings (view / edit for all regions); every switch is audited `pmo_type_update` with the type
 * before and after and the reason. This is the setting PMO-01/PMO-02/PMO-03 and every other PMO item read.
 */
@Injectable()
export class PmoTypeService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** GET /settings/pmo-type: the effective type with its governance and its source (global or default). */
  async get(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: { type: PmoType; governance: PmoGovernance; source: "global" | "default"; types: PmoGovernance[] } }[]>(
      Prisma.sql`SELECT pmo_type_get() AS j`,
    );
    const limits = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT pmo_governance_limits_json() AS j`,
    );
    const behavior = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT pmo_type_behavior_json() AS j`,
    );
    return { ...r[0]!.j, governance_limits: limits[0]!.j, behavior: behavior[0]!.j, can_edit: await this.access.isAdmin("admin.settings", "edit") };
  }

  /** PUT /settings/pmo-type: switch the type. Returns the new type, its governance and the previous type. */
  async save(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(pmoTypeSaveSchema, raw);
    // Atomic: one database call saves the type and the governance limits together
    // (pmo_type_save_all validates the limits first; any failure leaves both untouched).
    const { version, ...cfg } = b.governance_limits ?? { version: undefined };
    const r = await this.db.tx.$queryRaw<{ j: { type: PmoType; governance: PmoGovernance; previous_type: PmoType; source: "global"; governance_limits?: Record<string, unknown> } }[]>(
      Prisma.sql`SELECT pmo_type_save_all(${b.type}::text, ${b.governance_limits ? JSON.stringify(cfg) : null}::jsonb, ${b.reason}::text, ${version ?? null}::integer) AS j`,
    );
    return r[0]!.j;
  }
}
