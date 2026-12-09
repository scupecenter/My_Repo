import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * Warehouse inbound chain P2 + P3 (contract 0.15.3250, migration 3250): packs and pallets of a receipt line, the variants (aliases) of an item, retro serials
 * and the shipment view. The packs travel inside the lines of POST /warehouse/movements. This service owns:
 *   getState() / setState()   setting warehouse.packing (enabled, pallet types, retro serials): System Admin, reason, step-up, If-Match, audited
 *   shipments() / shipment()  parent receipt plus parts with totals rolled up; needs the warehouse module view, row-level security applies
 *   problems()                pallet numbers (18 digits) with a wrong SSCC check digit
 *   variants() / saveVariant() / find()  the aliases of one primary item code; saving needs the item master right (warehouse_items edit)
 */
const putBody = z.object({
  enabled: z.boolean(), pallet_types: z.array(z.string().trim().min(1).max(40)).max(30), retro_serials: z.boolean(), reason: z.string().trim().min(3).max(1000),
}).strict();
const variantBody = z.object({
  code: z.string().trim().min(1).max(60), label: z.string().trim().max(120).nullable().optional(), is_active: z.boolean().optional(), reason: z.string().trim().min(3).max(1000),
}).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WhPackingState {
  enabled: boolean; pallet_types: string[]; retro_serials: boolean; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class WhPackingService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getState(): Promise<WhPackingState> {
    return (await this.db.tx.$queryRaw<{ r: WhPackingState }[]>(Prisma.sql`SELECT wh_packing_state() AS r`))[0]!.r;
  }

  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WhPackingState> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: WhPackingState }[]>(
      Prisma.sql`SELECT admin_set_wh_packing(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  private uuidParam(v: string | undefined, path: string): string | undefined {
    if (v !== undefined && !UUID.test(v)) throw problems.validation([{ path, code: 'invalid', message: `${path.slice(1)} is an id.` }]);
    return v;
  }

  private limitParam(q: Query): number {
    const raw = oneParam(q, 'limit');
    const n = raw === undefined ? 100 : Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 500) throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 500.' }]);
    return n;
  }

  /** GET /warehouse/inbound/shipments?site_id=&q=&limit= */
  async shipments(auth: AuthContext, q: Query) {
    await this.access.requireModuleView(auth, 'warehouse');
    const site = this.uuidParam(oneParam(q, 'site_id'), '/site_id'); const text = oneParam(q, 'q'); const limit = this.limitParam(q);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_shipments(${site ?? null}::uuid, ${text ?? null}::text, NULL::uuid, ${limit}::int) AS r`))[0]!.r;
  }

  /** GET /warehouse/inbound/shipments/:entityId (the parent receipt) */
  async shipment(auth: AuthContext, entityId: string) {
    await this.access.requireModuleView(auth, 'warehouse');
    this.uuidParam(entityId, '/entity_id');
    const r = (await this.db.tx.$queryRaw<{ r: { items: unknown[] } }[]>(Prisma.sql`SELECT wh_shipments(NULL::uuid, NULL::text, ${entityId}::uuid, 1) AS r`))[0]!.r;
    if (r.items.length === 0) throw problems.notFound('shipment');
    return r.items[0];
  }

  /** GET /warehouse/inbound/packing-problems?site_id=&limit= */
  async problems(auth: AuthContext, q: Query) {
    await this.access.requireModuleView(auth, 'warehouse');
    const site = this.uuidParam(oneParam(q, 'site_id'), '/site_id'); const limit = this.limitParam(q);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_packing_problems(${site ?? null}::uuid, ${limit}::int) AS r`))[0]!.r;
  }

  async variants(itemId: string) {
    this.uuidParam(itemId, '/item_id');
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_item_variants(${itemId}::uuid) AS r`))[0]!.r;
  }

  async saveVariant(auth: AuthContext, itemId: string, raw: unknown) {
    this.uuidParam(itemId, '/item_id');
    const b = parse(variantBody, raw);
    await this.access.requireAdmin('warehouse_items', 'edit');
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT admin_save_wh_item_variant(${itemId}::uuid, ${b.code}::text, ${b.label ?? null}::text, ${b.is_active ?? true}::boolean, ${b.reason}::text) AS r`))[0]!.r;
  }

  /** GET /warehouse/item-lookup?code= : the item a written code means (primary code first, then a variant). */
  async find(q: Query) {
    const code = oneParam(q, 'code');
    if (code === undefined || code.trim() === '' || code.length > 60) throw problems.validation([{ path: '/code', code: 'invalid', message: 'code is 1 to 60 characters.' }]);
    const r = (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_item_find(${code}::text) AS r`))[0]!.r;
    if (r === null) throw problems.notFound('item');
    return r;
  }
}
