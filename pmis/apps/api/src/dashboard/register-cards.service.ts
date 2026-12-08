import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

const querySchema = z.object({ keys: z.string().max(2000).optional() }).strict();
const KEY = /^[a-z][a-z_0-9]{1,30}$/;

/**
 * The per-register dashboard cards (FINAL-S1, contract 0.15.1981, migration 1981): the catalogue of Settings > Dashboard lists one card
 * `register_<key>` per enabled, active register and this read serves its counts. The caller needs dashboard.view; a register whose module
 * the caller may not view in any region is left out of the answer, and the counter itself filters the rows by the caller's regions
 * (app_region_read, as derive_values of 0363 does). Read only: no state, no grant, no permission change.
 */
@Injectable()
export class RegisterCardsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /dashboard/register-cards?keys=a,b */
  async get(auth: AuthContext, q: Record<string, unknown>) {
    await this.access.requireModuleView(auth, "dashboard");
    const keys = [
      ...new Set(
        (parse(querySchema, q).keys ?? "")
          .split(",")
          .map((k) => k.trim())
          .filter((k) => KEY.test(k)),
      ),
    ].slice(0, 60);
    if (!keys.length) return { items: [] };
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>(
      Prisma.sql`SELECT register_key, module_key FROM register_definitions WHERE register_key = ANY(${keys}::text[])`,
    );
    const allowed: string[] = [];
    for (const d of defs) {
      const regions = await this.access.regions(d.module_key, "view");
      if (regions === null || regions.length > 0) allowed.push(d.register_key);
    }
    if (!allowed.length) return { items: [] };
    const rows = await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`SELECT dashboard_register_card(${allowed}::text[]) AS j`);
    return { items: rows[0]?.j ?? [] };
  }
}
