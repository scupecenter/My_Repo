import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * Landed cost of an inbound shipment (migration 3580). Off by default (setting warehouse.landed_cost).
 *   getState() / setState()  the setting (enabled, method value|qty|weight, kinds, currency): System Admin, reason, step-up, If-Match, audited
 *   view()                   cost lines, receipt lines with allocation and landed unit cost, invoice candidates of the same order (module view)
 *   saveCosts()              replaces the cost lines of a shipment and recomputes (warehouse edit right)
 *   recompute()              recomputes after prices, parts or weights changed
 *   setOverride()            a manual landed unit cost of one line; kept by every recompute
 *   setItemWeight()          the weight basis of an item (item master right)
 *   valuation()              stock value of the central store: on hand x item cost (landed cost when post_valuation is on, else the order price)
 *   finance()                BOQ and finance view of one order (or the orders that have shipment costs): landed vs price, costs by kind, invoice links
 */
const reason = z.string().trim().min(3).max(1000);
const putBody = z.object({
  enabled: z.boolean(), method: z.enum(['value', 'qty', 'weight']), kinds: z.array(z.string().trim().min(1).max(40)).min(1).max(12),
  currency: z.string().trim().regex(/^[A-Z]{3}$/), post_valuation: z.boolean(), reason,
}).strict();
const costsBody = z.object({
  items: z.array(z.object({
    kind: z.string().trim().min(1).max(40), amount: z.number().min(0).max(1_000_000_000), invoice_entity_id: z.string().uuid().nullable().optional(),
    note: z.string().trim().max(300).nullable().optional(), incurred_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  }).strict()).max(30),
  reason,
}).strict();
const reasonOnly = z.object({ reason }).strict();
const overrideBody = z.object({ landed_unit_cost: z.number().min(0).max(1_000_000_000).nullable(), reason }).strict();
const weightBody = z.object({ unit_weight_kg: z.number().gt(0).max(100000).nullable(), reason }).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WhLandedState {
  enabled: boolean; method: 'value' | 'qty' | 'weight'; kinds: string[]; currency: string; post_valuation: boolean; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class WhLandedService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private id(v: string, path: string): string {
    if (!UUID.test(v)) throw problems.validation([{ path, code: 'invalid', message: `${path.slice(1)} is an id.` }]);
    return v;
  }

  async getState(): Promise<WhLandedState> {
    return (await this.db.tx.$queryRaw<{ r: WhLandedState }[]>(Prisma.sql`SELECT wh_landed_state() AS r`))[0]!.r;
  }

  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WhLandedState> {
    const { reason: why, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: WhLandedState }[]>(
      Prisma.sql`SELECT admin_set_wh_landed(${JSON.stringify(body)}::jsonb, ${why}::text, ${etag}::int) AS r`))[0]!.r;
  }

  async view(auth: AuthContext, shipmentId: string) {
    await this.access.requireModuleView(auth, 'warehouse');
    this.id(shipmentId, '/entity_id');
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_landed_view(${shipmentId}::uuid) AS r`))[0]!.r;
  }

  async saveCosts(auth: AuthContext, shipmentId: string, raw: unknown) {
    this.id(shipmentId, '/entity_id');
    const b = parse(costsBody, raw);
    await this.access.requireAdmin('warehouse', 'edit');
    await this.stepUp.require(auth);
    const items = b.items.map((i) => ({ kind: i.kind, amount: i.amount, invoice_entity_id: i.invoice_entity_id ?? null, note: i.note ?? null, incurred_on: i.incurred_on ?? null }));
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT admin_save_wh_shipment_costs(${shipmentId}::uuid, ${JSON.stringify(items)}::jsonb, ${b.reason}::text) AS r`))[0]!.r;
  }

  async recompute(auth: AuthContext, shipmentId: string, raw: unknown) {
    this.id(shipmentId, '/entity_id');
    const b = parse(reasonOnly, raw);
    await this.access.requireAdmin('warehouse', 'edit');
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT admin_recompute_wh_landed(${shipmentId}::uuid, ${b.reason}::text) AS r`))[0]!.r;
  }

  async setOverride(auth: AuthContext, lineId: string, raw: unknown) {
    this.id(lineId, '/line_id');
    const b = parse(overrideBody, raw);
    await this.access.requireAdmin('warehouse', 'edit');
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT admin_set_wh_landed_override(${lineId}::uuid, ${b.landed_unit_cost}::numeric, ${b.reason}::text) AS r`))[0]!.r;
  }

  async setItemWeight(auth: AuthContext, itemId: string, raw: unknown) {
    this.id(itemId, '/item_id');
    const b = parse(weightBody, raw);
    await this.access.requireAdmin('warehouse_items', 'edit');
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT admin_set_wh_item_weight(${itemId}::uuid, ${b.unit_weight_kg}::numeric, ${b.reason}::text) AS r`))[0]!.r;
  }

  /** GET /warehouse/inbound/stock-valuation?item_id= */
  async valuation(auth: AuthContext, item: string | undefined) {
    await this.access.requireModuleView(auth, 'warehouse');
    if (item !== undefined) this.id(item, '/item_id');
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_stock_valuation(${item ?? null}::uuid) AS r`))[0]!.r;
  }

  /** GET /warehouse/inbound/landed-finance?order_id= (a procurement record id; empty lists the orders that have shipment costs) */
  async finance(auth: AuthContext, order: string | undefined) {
    await this.access.requireModuleView(auth, 'warehouse');
    if (order !== undefined) this.id(order, '/order_id');
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_landed_finance(${order ?? null}::text, 200::int) AS r`))[0]!.r;
  }
}
