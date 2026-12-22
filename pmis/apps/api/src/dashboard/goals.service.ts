import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { DbCallService } from "../db/db-call.service";
import { goalsPutSchema } from "./goals.schema";
import { VersionedSettingService } from "./versioned-setting.service";

interface GoalsJson {
  version: number;
  goals: unknown[];
  updated_at: string | null;
  updated_by: string | null;
  catalogue: unknown;
}

/**
 * Goals with automatic progress (contract 0.15.160). The list and the progress need dashboard.view (the sites counted are the ones the caller may
 * read, row-level security). The write goes through admin_save_goals: admin.settings edit for all regions, reason, If-Match, audited.
 */
@Injectable()
export class GoalsService extends VersionedSettingService<GoalsJson, typeof goalsPutSchema> {
  constructor(db: DbCallService, access: AccessService) {
    super(db, access, {
      viewModule: "dashboard",
      schema: goalsPutSchema,
      read: async (db) => await db.json<GoalsJson>(Prisma.sql`SELECT goals_json() AS j`),
      save: async (db, b, version) => await db.json<GoalsJson>(Prisma.sql`
        SELECT admin_save_goals(${JSON.stringify({ goals: b.goals })}::jsonb, ${b.reason}::text, ${version}::int) AS j`),
      pick: (j) => ({ goals: j.goals, catalogue: j.catalogue }),
      includeEmployeeId: false,
    });
  }

  /** GET /goals/progress */
  async progress(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.rows<{ j: unknown[] }[]>(Prisma.sql`SELECT goals_progress() AS j`);
    return { goals: r[0]!.j };
  }
}
