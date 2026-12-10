import { Controller, Get, Query } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { mapDbError } from "../common/db-errors";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { stockValueTotals, valuationState } from "../warehouse/valuation";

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
      // 7262: with the valuation on, the totals and each group carry the stock value (average unit cost times on hand, costed items only).
      // The on-hand figures are the central stock for every reader of the module, so the value needs no region filter.
      const val = await valuationState(this.db);
      if (val.enabled) {
        const totals = await stockValueTotals(this.db);
        const t2 = out.totals as Record<string, unknown>;
        t2.stock_value = totals.total;
        for (const g of out.groups as Record<string, unknown>[]) g.stock_value = totals.groups.get(g.group as string) ?? null;
      }
      return out;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
