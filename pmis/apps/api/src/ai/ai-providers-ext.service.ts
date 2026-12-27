import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parse } from "../common/zod";
import { DbCallService } from "../db/db-call.service";
import { z } from "zod";
import { AI_PROVIDER_CATALOG, aiApplyMapping, aiConflictDecision, aiDedupeKey } from "./ai-provider-catalog";

const linkSchema = z.object({
  provider: z.string().trim().min(1).max(60),
  external_id: z.string().trim().min(1).max(300),
  site_id: z.string().uuid(),
  record: z.record(z.string(), z.unknown()),
  field_mapping: z.record(z.string().max(80), z.string().max(80)).default({}),
  conflict_policy: z.enum(["manual", "provider_wins", "local_wins"]).default("manual"),
}).strict();

/** AI provider surfaces (25): catalogue, Report Center rows, Connect Mobile summary,
 * inbound link apply (custom mapping + conflict, FK to sites), delivery log/DLQ. */
@Injectable()
export class AiProvidersExtService {
  constructor(private readonly dbCall: DbCallService, private readonly access: AccessService) {}
  private one<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> { return this.dbCall.call<T>(auth, sql); }

  catalogue() { return { tab: "ai", providers: AI_PROVIDER_CATALOG }; }

  async report(auth: AuthContext) {
    await this.access.requireAdmin("admin.settings", "view");
    return this.one(auth, Prisma.sql`SELECT ai_provider_report_json() AS r`);
  }
  mobileSummary() {
    return { providers: AI_PROVIDER_CATALOG.map((p) => ({ key: p.key, label_en: p.label_en, label_ar: p.label_ar, operations: p.operations })) };
  }
  async link(auth: AuthContext, raw: unknown) {
    const b = parse(linkSchema, raw);
    await this.access.requireAdmin("admin.settings", "view");
    const mapped = aiApplyMapping(b.record, b.field_mapping);
    const existing = await this.one<{ mapped: Record<string, unknown> } | null>(auth,
      Prisma.sql`SELECT ai_inbound_link_json(${b.provider}::text, ${b.external_id}::text) AS r`);
    const decision = aiConflictDecision(b.conflict_policy, existing?.mapped ?? {}, mapped);
    if (decision === "keep") return { decision, applied: false };
    return this.one(auth, Prisma.sql`SELECT ai_inbound_link_apply(${b.provider}::text, ${b.external_id}::text,
      ${b.site_id}::uuid, ${JSON.stringify(mapped)}::jsonb, ${decision}::text) AS r`);
  }
  async recordDelivery(auth: AuthContext, provider: string, operation: string, status: "delivered" | "dlq",
    attempts: number, httpStatus: number | null, subject: string) {
    return this.one(auth, Prisma.sql`SELECT ai_delivery_log_add(${provider}::text, ${operation}::text,
      ${status}::text, ${attempts}::int, ${httpStatus}::int, ${aiDedupeKey(provider, operation, subject)}::text) AS r`);
  }
}
