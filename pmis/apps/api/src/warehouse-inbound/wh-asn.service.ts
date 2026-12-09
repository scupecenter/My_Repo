import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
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
 * Warehouse completeness (b), contract 0.15.3450, migration 3450: the advance shipping notice (ASN).
 *   getState() / setState()  setting warehouse.asn (enabled false by default, tolerance_pct): System Admin, reason, step-up, If-Match, audited
 *   prefill()                the expected lines of a Shipment No. in the shape of a receipt line
 *   variance()               expected against received per item (matched, short, over, unexpected, not_received); derived on read
 *   save()                   replace the expected lines of one Shipment No.; item master right, reason, step-up, audited
 */
const putBody = z.object({ enabled: z.boolean(), tolerance_pct: z.number().min(0).max(100), reason: z.string().trim().min(3).max(1000) }).strict();
const saveBody = z.object({
  lines: z.array(z.object({
    item_id: z.guid(), qty: z.number().positive(), variant_code: z.string().trim().max(60).nullable().optional(),
    pack_no: z.string().trim().max(60).nullable().optional(), pallet_no: z.string().trim().max(60).nullable().optional(),
  }).strict()).max(500),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface WhAsnState {
  enabled: boolean; tolerance_pct: number; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class WhAsnService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getState(): Promise<WhAsnState> {
    return (await this.db.tx.$queryRaw<{ r: WhAsnState }[]>(Prisma.sql`SELECT wh_asn_state() AS r`))[0]!.r;
  }

  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WhAsnState> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: WhAsnState }[]>(
      Prisma.sql`SELECT admin_set_wh_asn(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  private shipment(q: Query): string {
    const s = oneParam(q, 'shipment_no');
    if (s === undefined || s.trim() === '' || s.length > 60) throw problems.validation([{ path: '/shipment_no', code: 'invalid', message: 'shipment_no is 1 to 60 characters.' }]);
    return s;
  }

  async prefill(q: Query) {
    const s = this.shipment(q);
    return { shipment_no: s, items: (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_asn_prefill(${s}::text) AS r`))[0]!.r };
  }

  async variance(q: Query) {
    const s = this.shipment(q);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_asn_variance(${s}::text) AS r`))[0]!.r;
  }

  async save(auth: AuthContext, shipmentNo: string, raw: unknown) {
    if (shipmentNo.trim() === '' || shipmentNo.length > 60) throw problems.validation([{ path: '/shipment_no', code: 'invalid', message: 'shipment_no is 1 to 60 characters.' }]);
    const b = parse(saveBody, raw);
    await this.access.requireAdmin('warehouse_items', 'edit');
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT admin_save_wh_asn(${shipmentNo}::text, ${JSON.stringify(b.lines)}::jsonb, ${b.reason}::text) AS r`))[0]!.r;
  }
}
