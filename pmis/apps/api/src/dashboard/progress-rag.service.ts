import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { progressRagPutSchema } from "./progress-rag.schema";
import { VersionedSettingService } from "./versioned-setting.service";

interface RagJson {
  items: unknown[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Settings review gap 5 (contract 0.15.432): green and amber thresholds of the SPI, the progress against plan and the weekly velocity (setting dashboard.progress_rag).
 * A figure is coloured only after an admin turns it on and saves it, so nothing changes on deploy. Reads need dashboard.view. The write goes through
 * admin_save_progress_rag (admin.settings edit for all regions, reason, If-Match, audited). The colour is worked out when the figure is drawn.
 */
@Injectable()
export class ProgressRagService extends VersionedSettingService<RagJson, typeof progressRagPutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      viewModule: "dashboard",
      schema: progressRagPutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: RagJson }[]>`SELECT progress_rag_json() AS j`)[0]!.j,
      save: async (db, b, version) => (await db.tx.$queryRaw<{ j: RagJson }[]>(Prisma.sql`
        SELECT admin_save_progress_rag(${JSON.stringify(b.items)}::jsonb, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      pick: j => ({ items: j.items }),
    });
  }
}
