import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const putBody = z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();

export interface WarehouseLotsStateDto {
  enabled: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

export interface LotLevelDto {
  item_id: string;
  item_code: string;
  item_name: string;
  uom: string | null;
  lot_no: string;
  expiry_date: string | null;
  on_hand: number;
  reserved: number;
  available: number;
}

/**
 * The per-lot stock of an item: the lots a posted receipt brought (wh_movement_lots) minus the lots delivery notes took, pending notes counted as reserved.
 * One row per item, lot number and expiry date. The oldest expiry comes first, a lot without a date last (first-expiry-first). Row security applies.
 */
const LOT_LEVELS = Prisma.sql`
  SELECT i.id::text AS item_id, i.item_code, i.name AS item_name, i.unit AS uom, lo.lot_no, to_char(lo.expiry_date, 'YYYY-MM-DD') AS expiry_date,
    coalesce(sum(CASE WHEN m.kind = 'receipt' AND m.status = 'posted' THEN lo.qty WHEN m.kind = 'issue' AND m.status = 'posted' THEN -lo.qty ELSE 0 END), 0)::float8 AS on_hand,
    coalesce(sum(CASE WHEN m.kind = 'issue' AND m.status = 'pending' THEN lo.qty ELSE 0 END), 0)::float8 AS reserved
  FROM wh_movement_lots lo
  JOIN wh_movements m ON m.id = lo.movement_id AND m.status <> 'cancelled' AND m.kind IN ('receipt', 'issue')
  JOIN warehouse_items i ON i.id = lo.item_id
  GROUP BY i.id, i.item_code, i.name, i.unit, lo.lot_no, lo.expiry_date`;

/**
 * Warehouse lots with expiry per lot and first-expiry-first (migration 1510, contract 0.15.1510). The option is off by default (setting warehouse.lots):
 * Warehouse lots with expiry per lot and first-expiry-first (migration 3822, contract 0.15.3822). The option is off by default (setting warehouse.lots):
 * while it is off the lots of a line are refused by the database and the screens show nothing about lots. Everyone who may see the stock reads the lots;
 * only a System Admin changes the option, with a reason, a step-up and If-Match, and the database audits it (wh_lots_update).
 */
@Injectable()
export class WarehouseLotsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private async state(sql: Prisma.Sql): Promise<WarehouseLotsStateDto> {
    const rows = await this.db.tx.$queryRaw<{ r: WarehouseLotsStateDto }[]>(sql);
    return rows[0]!.r;
  }

  get(): Promise<WarehouseLotsStateDto> {
    return this.state(Prisma.sql`SELECT wh_lots_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WarehouseLotsStateDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.state(Prisma.sql`SELECT admin_set_wh_lots(${b.enabled}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
  }

  private async enabled(): Promise<boolean> {
    return (await this.get()).enabled;
  }

  private itemParam(q: Query, required: boolean): string | undefined {
    const item = oneParam(q, 'item_id');
    if (item === undefined) {
      if (required) throw problems.validation([{ path: '/item_id', code: 'required', message: 'item_id is required.' }]);
      return undefined;
    }
    if (!uuidSchema.safeParse(item).success) throw problems.validation([{ path: '/item_id', code: 'invalid', message: 'item_id is a uuid.' }]);
    return item;
  }

  /** GET /warehouse/stock/lots: the lots with stock left (or all with include_empty), oldest expiry first. Empty while the option is off. */
  async levels(q: Query): Promise<{ enabled: boolean; items: LotLevelDto[] }> {
    await this.access.requireRegions('warehouse', 'view');
    const item = this.itemParam(q, false);
    if (!(await this.enabled())) return { enabled: false, items: [] };
    const empty = oneParam(q, 'include_empty') === 'true';
    const rows = await this.db.tx.$queryRaw<(Omit<LotLevelDto, 'available'>)[]>(Prisma.sql`
      SELECT * FROM (${LOT_LEVELS}) t WHERE ${item ? Prisma.sql`t.item_id = ${item}` : Prisma.sql`true`} ${empty ? Prisma.empty : Prisma.sql`AND t.on_hand - t.reserved > 0`}
      ORDER BY t.expiry_date NULLS LAST, t.lot_no LIMIT 500`);
    return { enabled: true, items: rows.map((r) => ({ ...r, available: Math.round((r.on_hand - r.reserved) * 1000) / 1000 })) };
  }

  /**
   * GET /warehouse/lots/suggest?item_id=&qty=: how to cover a quantity from the lots, the oldest expiry first (a lot without a date last). A suggestion only:
   * nothing is reserved. `short` is what the lots cannot cover (the rest is unlotted stock).
   */
  async suggest(q: Query): Promise<{ enabled: boolean; allocations: { lot_no: string; expiry_date: string | null; qty: number }[]; short: number }> {
    await this.access.requireRegions('warehouse', 'view');
    const item = this.itemParam(q, true)!;
    const qty = Number(oneParam(q, 'qty'));
    if (!Number.isFinite(qty) || qty <= 0 || Math.round(qty * 1000) !== qty * 1000) throw problems.validation([{ path: '/qty', code: 'invalid', message: 'qty is a number above zero with up to 3 decimals.' }]);
    const lv = await this.levels({ item_id: item });
    if (!lv.enabled) return { enabled: false, allocations: [], short: qty };
    let left = Math.round(qty * 1000);
    const allocations: { lot_no: string; expiry_date: string | null; qty: number }[] = [];
    for (const l of lv.items) {
      if (left <= 0) break;
      const take = Math.min(left, Math.round(l.available * 1000));
      if (take > 0) { allocations.push({ lot_no: l.lot_no, expiry_date: l.expiry_date, qty: take / 1000 }); left -= take; }
    }
    return { enabled: true, allocations, short: left / 1000 };
  }
}
