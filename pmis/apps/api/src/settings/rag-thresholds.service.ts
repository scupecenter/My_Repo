import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { ragThresholdsPutSchema } from "./rag-thresholds.schema";

interface RagJson {
  items: unknown[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * ENG-19 (contract 0.15.2860): Settings > RAG thresholds, the one home of every red/amber/green threshold (setting rag.thresholds).
 * The read is the full catalogue with the stored or suggested numbers (any signed-in user: the numbers only colour figures the
 * reader already sees, like the contractor thresholds of 0180); consumers that colour server-side read rag_contexts_resolved()
 * directly. The write is admin_save_rag_thresholds (admin.settings edit for all regions, reason, If-Match, audited as
 * rag_thresholds_update with before and after). Nothing is recoloured on deploy: every new context is off until an admin turns
 * it on and saves it.
 */
@Injectable()
export class RagThresholdsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: RagJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(
        Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`,
      );
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, items: j.items, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/rag-thresholds */
  async get(_auth: AuthContext) {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    const r = await this.db.tx.$queryRaw<{ j: RagJson }[]>(Prisma.sql`SELECT rag_thresholds_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/rag-thresholds */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(ragThresholdsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: RagJson }[]>(Prisma.sql`
      SELECT admin_save_rag_thresholds(${JSON.stringify(b.items)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
