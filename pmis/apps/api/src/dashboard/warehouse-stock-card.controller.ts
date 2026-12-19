import { Controller, Get, Query } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { mapDbError } from "../common/db-errors";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { contextThresholdOf, ragColour } from "../common/rag";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const querySchema = z.object({ from: day.optional(), to: day.optional() }).strict();

/**
 * Warehouse stock card of the dashboard (contract tag `dashboard`, 0.15.593): per item group the quantities received, issued and returned in a period and the
 * stock on hand and available today. Needs dashboard.view and warehouse.view; the issues and returns of sites are limited to the caller's warehouse regions.
 */
@Controller("dashboard")
export class WarehouseStockCardController {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  @Get("warehouse-stock")
  async summary(@Auth() auth: AuthContext, @Query() raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const regs = await this.access.requireRegions("warehouse", "view");
    const q = parse(querySchema, raw);
    try {
      const r = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT wh_stock_summary(${q.from ?? null}::date, ${q.to ?? null}::date, ${regs}::int[]) AS r`,
      );
      const out = r[0]!.r;
      // ENG-19 (0.15.4918): the totals carry the colour of the two warehouse contexts while they are enabled (null while off).
      const contexts = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT rag_contexts_resolved() AS j`);
      const totals = (out.totals ?? {}) as Record<string, unknown>;
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
      const rrTh = contextThresholdOf(contexts[0]?.j, "warehouse_receive_rate");
      const ssTh = contextThresholdOf(contexts[0]?.j, "warehouse_stock_shortage_pct");
      const rrTone = rrTh ? ragColour(num(totals.receive_rate), rrTh.green, rrTh.amber, rrTh.direction) : null;
      totals.receive_rate_rag = rrTone === "none" ? null : rrTone;
      const ssTone = ssTh ? ragColour(num(totals.shortage_pct), ssTh.green, ssTh.amber, ssTh.direction) : null;
      totals.shortage_pct_rag = ssTone === "none" ? null : ssTone;
      return { ...out, totals };
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
