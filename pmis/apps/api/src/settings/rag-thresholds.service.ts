import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { VersionedSettingService } from "../dashboard/versioned-setting.service";
import { ragThresholdsPutSchema } from "./rag-thresholds.schema";

interface RagJson {
  items: unknown[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * ENG-19 (contract 0.15.4918): Settings > RAG thresholds, the one home of every red/amber/green threshold (setting rag.thresholds).
 * The read is the full catalogue with the stored or suggested numbers (any signed-in user: the numbers only colour figures the
 * reader already sees, like the contractor thresholds of 0180); consumers that colour server-side read rag_contexts_resolved()
 * directly. The write is admin_save_rag_thresholds (admin.settings edit for all regions, reason, If-Match, audited as
 * rag_thresholds_update with before and after). Nothing is recoloured on deploy: every new context is off until an admin turns
 * it on and saves it.
 */
@Injectable()
export class RagThresholdsService extends VersionedSettingService<RagJson, typeof ragThresholdsPutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      schema: ragThresholdsPutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: RagJson }[]>(Prisma.sql`SELECT rag_thresholds_json() AS j`))[0]!.j,
      save: async (db, b, version) => (await db.tx.$queryRaw<{ j: RagJson }[]>(Prisma.sql`
        SELECT admin_save_rag_thresholds(${JSON.stringify(b.items)}::jsonb, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      pick: (j) => ({ items: j.items }),
    });
  }
}
