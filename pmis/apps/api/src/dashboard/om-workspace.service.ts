import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parse } from "../common/zod";
import { DbCallService } from "../db/db-call.service";
import { omLifecycleTransitionSchema, omSiteIdSchema } from "./om-workspace.schema";

/**
 * O&M workspace (contract 0.15.999746, migration 999746): Portfolio /
 * Delivery / O&M over the existing engines only. The read is the O&M
 * dashboard inside the Dashboard engine (dashboard.view regions, the same
 * fence as every dashboard card); the write is one lifecycle step through
 * the definer door, which re-checks the owning register module, the site
 * region, the sequence and the stage gates (spare at PAC, fault reference,
 * CUSTOMER_SITE + SubWO, FAC evidence, retention percent). Ask stays
 * can_execute=false and external accounts are blocked in the door itself,
 * whatever the settings hold. No parallel surface, register or permission.
 */
@Injectable()
export class OmWorkspaceLifecycleService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
  ) {}

  /** GET /dashboard/om-workspace */
  async workspace(_auth: AuthContext) {
    const regions = await this.access.requireRegions("dashboard", "view");
    return this.db.json(Prisma.sql`SELECT om_workspace_json(${regions}::integer[]) AS j`);
  }

  /** POST /dashboard/om-workspace/sites/{site_id}/lifecycle */
  async transition(auth: AuthContext, siteId: string, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const id = parse(omSiteIdSchema, siteId);
    const b = parse(omLifecycleTransitionSchema, raw);
    const { to_stage, reason, ...payload } = b;
    return this.db.call(
      auth,
      Prisma.sql`SELECT om_lifecycle_transition(${id}::uuid, ${to_stage}::text,
        ${JSON.stringify(payload)}::jsonb, ${reason}::text) AS r`,
    );
  }
}
