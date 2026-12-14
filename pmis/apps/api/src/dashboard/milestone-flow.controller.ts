import { Controller, Get, Query } from "@nestjs/common";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { Auth } from "../auth/decorators";
import type { AuthContext } from "../auth/auth.types";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

const querySchema = z.object({ weeks: z.coerce.number().int().min(4).max(52).default(12) }).strict();

/** Milestone counts of the saved weekly snapshots, for the burnup, burndown and cumulative flow views (contract tag `dashboard`, 0.15.9521). Needs dashboard.view; the sites are those of the caller's sites regions. */
@Controller("dashboard")
export class MilestoneFlowController {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  @Get("milestone-flow")
  async flow(@Auth() auth: AuthContext, @Query() raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const q = parse(querySchema, raw);
    const scope = await this.access.regions("sites", "view");
    if (Array.isArray(scope) && scope.length === 0) return { weeks: q.weeks, as_of: null, available: false, items: [] };
    const r = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT dash_milestone_flow(${scope}::int[], ${q.weeks}::int) AS r`);
    return { available: true, ...r[0]!.r };
  }
}
