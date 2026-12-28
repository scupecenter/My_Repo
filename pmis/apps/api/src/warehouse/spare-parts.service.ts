import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

const reason = z.string().trim().min(3).max(2000);
const discipline = z.enum(["CW", "TE", "POWER", "FIBER", "FULL_SITE"]);
const owningUnit = z.enum(["DELIVERY", "OM"]);
const filters = z
  .object({
    site_id: z.guid().optional(),
    contract_id: z.guid().optional(),
    project_id: z.guid().optional(),
    discipline: discipline.optional(),
    owning_unit: owningUnit.optional(),
    spare_only: z.boolean().optional(),
  })
  .strict();
const settings = z
  .object({
    enabled: z.boolean(),
    require_contract: z.boolean(),
    require_site: z.boolean(),
    low_stock_alert: z.boolean(),
    reason,
  })
  .strict();
const allocation = z
  .object({
    id: z.guid().optional(),
    item_id: z.guid(),
    contract_id: z.guid().nullable().optional(),
    site_id: z.guid().nullable().optional(),
    project_id: z.guid().nullable().optional(),
    discipline: discipline.default("FULL_SITE"),
    owning_unit: owningUnit.default("DELIVERY"),
    allocated_qty: z.number().positive().max(1_000_000_000),
    reserved_qty: z.number().min(0).max(1_000_000_000).default(0),
    reason,
  })
  .strict();
const consume = z
  .object({
    qty: z.number().positive().max(1_000_000_000),
    work_order_ref: z.string().trim().min(1).max(500),
    reason,
  })
  .strict();
const transfer = z
  .object({
    to_unit: owningUnit,
    qty: z.number().positive().max(1_000_000_000),
    trigger_type: z.enum(["PAC", "HOTO", "FAC", "LEGACY_HOTO_BACKFILL"]),
    reference: z.string().trim().min(1).max(500),
    reason,
  })
  .strict();
const finalize = z.object({ ...filters.shape, reason }).strict();

type Json = Record<string, unknown>;

/**
 * 999730: contractual spare parts and material reconciliation over the one
 * Warehouse. All custody, permission, audit and Outbox rules live in the
 * SECURITY DEFINER doors; this service only validates shape and If-Match.
 */
@Injectable()
export class SparePartsService {
  constructor(private readonly db: DbService) {}

  private async one(sql: Prisma.Sql): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ v: Json }[]>(sql);
    return rows[0]?.v ?? {};
  }

  async settings(): Promise<Json> {
    return this.one(Prisma.sql`SELECT om_spare_parts_json() AS v`);
  }

  async saveSettings(ifMatch: string | undefined, body: unknown): Promise<Json> {
    const input = parse(settings, body);
    const { reason: why, ...config } = input;
    return this.one(
      Prisma.sql`SELECT admin_save_om_spare_parts(${JSON.stringify(config)}::jsonb, ${why}, ${parseIfMatch(ifMatch)}) AS v`,
    );
  }

  async allocations(query: Record<string, unknown>): Promise<Json> {
    const input = parse(filters, {
      ...query,
      spare_only: query.spare_only === "true" ? true : query.spare_only === "false" ? false : undefined,
    });
    return this.one(
      Prisma.sql`SELECT om_spare_allocations_json(${JSON.stringify(input)}::jsonb) AS v`,
    );
  }

  async saveAllocation(ifMatch: string | undefined, body: unknown): Promise<Json> {
    const input = parse(allocation, body);
    const { reason: why, ...payload } = input;
    return this.one(
      Prisma.sql`SELECT om_spare_allocation_save(${JSON.stringify(payload)}::jsonb, ${why}, ${parseIfMatch(ifMatch)}) AS v`,
    );
  }

  async consume(id: string, ifMatch: string | undefined, body: unknown): Promise<Json> {
    const input = parse(consume, body);
    return this.one(
      Prisma.sql`SELECT om_spare_allocation_consume(${id}::uuid, ${input.qty}, ${input.work_order_ref}, ${input.reason}, ${parseIfMatch(ifMatch)}) AS v`,
    );
  }

  async transferCustody(id: string, ifMatch: string | undefined, body: unknown): Promise<Json> {
    const input = parse(transfer, body);
    return this.one(
      Prisma.sql`SELECT om_spare_custody_transfer(${id}::uuid, ${input.to_unit}, ${input.qty}, ${input.trigger_type}, ${input.reference}, ${input.reason}, ${parseIfMatch(ifMatch)}) AS v`,
    );
  }

  async reconciliation(query: Record<string, unknown>): Promise<Json> {
    const input = parse(filters, {
      ...query,
      spare_only: query.spare_only === "true" ? true : query.spare_only === "false" ? false : undefined,
    });
    return this.one(
      Prisma.sql`SELECT om_material_reconciliation_json(${JSON.stringify(input)}::jsonb) AS v`,
    );
  }

  async finalizeReconciliation(body: unknown): Promise<Json> {
    const input = parse(finalize, body);
    const { reason: why, ...payload } = input;
    return this.one(
      Prisma.sql`SELECT om_material_reconciliation_finalize(${JSON.stringify(payload)}::jsonb, ${why}) AS v`,
    );
  }
}
