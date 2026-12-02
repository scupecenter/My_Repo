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
 * Warehouse completeness (c), contract 0.15.3470, migration 3470: structured discrepancy reason codes on a receipt variance.
 *   getState() / setState()  setting warehouse.discrepancy (enabled false by default, reasons list): System Admin, reason, step-up, If-Match, audited
 *   suggest()                the not matched lines of the ASN variance with a suggested reason code
 *   save()                   record or change a discrepancy (item master right, reason, step-up, audited); claim status open, claimed, resolved
 *   report()                 the discrepancies with totals per reason code (supplier claims, KPIs)
 */
const putBody = z.object({ enabled: z.boolean(), reasons: z.array(z.string().trim().min(1).max(40)).max(30), reason: z.string().trim().min(3).max(1000) }).strict();
const saveBody = z.object({
  shipment_no: z.string().trim().min(1).max(60), item_id: z.guid(), reason_code: z.string().trim().min(1).max(40), qty: z.number().positive(),
  note: z.string().trim().max(1000).nullable().optional(), claim_status: z.enum(['open', 'claimed', 'resolved']).optional(), reason: z.string().trim().min(3).max(1000),
}).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface WhDiscrepancyState {
  enabled: boolean; reasons: string[]; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class WhDiscrepancyService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getState(): Promise<WhDiscrepancyState> {
    return (await this.db.tx.$queryRaw<{ r: WhDiscrepancyState }[]>(Prisma.sql`SELECT wh_discrepancy_state() AS r`))[0]!.r;
  }

  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WhDiscrepancyState> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: WhDiscrepancyState }[]>(
      Prisma.sql`SELECT admin_set_wh_discrepancy(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  async suggest(q: Query) {
    const s = oneParam(q, 'shipment_no');
    if (s === undefined || s.trim() === '' || s.length > 60) throw problems.validation([{ path: '/shipment_no', code: 'invalid', message: 'shipment_no is 1 to 60 characters.' }]);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_discrepancy_suggest(${s}::text) AS r`))[0]!.r;
  }

  async report(q: Query) {
    const status = oneParam(q, 'status'), from = oneParam(q, 'from'), to = oneParam(q, 'to');
    if (status !== undefined && !['open', 'claimed', 'resolved'].includes(status)) throw problems.validation([{ path: '/status', code: 'invalid', message: 'status is open, claimed or resolved.' }]);
    for (const [k, v] of [['from', from], ['to', to]] as const) if (v !== undefined && !DATE.test(v)) throw problems.validation([{ path: `/${k}`, code: 'invalid', message: `${k} is a date (YYYY-MM-DD).` }]);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT wh_discrepancy_report(${status ?? null}::text, ${from ?? null}::date, ${to ?? null}::date, 500::int) AS r`))[0]!.r;
  }

  async save(auth: AuthContext, id: string | null, raw: unknown) {
    if (id !== null && !UUID.test(id)) throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is an id.' }]);
    const b = parse(saveBody, raw);
    await this.access.requireAdmin('warehouse_items', 'edit');
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT admin_save_wh_discrepancy(${id}::uuid, ${b.shipment_no}::text, ${b.item_id}::uuid, ${b.reason_code}::text, ${b.qty}::numeric, ${b.note ?? null}::text, ${b.claim_status ?? null}::text, ${b.reason}::text) AS r`))[0]!.r;
  }
}
