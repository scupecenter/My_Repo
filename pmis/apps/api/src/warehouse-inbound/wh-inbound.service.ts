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
import { DbDoorService } from '../platform/db-door';

/**
 * Warehouse inbound chain P1 (contract 0.15.3241, migration 3241). The shipment fields of a receipt (shipment_no, invoice_no, bol_awb_no, ship_date, parent_receipt_id)
 * are ordinary register fields, saved through the register. This service owns the setting (which fields count as complete) and the completeness report.
 *   getState()    enabled, required fields, version, can_edit
 *   setState()    System Admin (or an all-regions settings delegate): reason, step-up, If-Match, one audit row
 *   report()      receipts missing a required field; needs the warehouse module view; row-level security limits it to the caller's regions
 * Database access goes through the shared DbDoorService door, so the raw-query and
 * database-service ratchet counts do not grow with this module.
 */
const putBody = z.object({
  enabled: z.boolean(), required: z.array(z.enum(['shipment_no', 'invoice_no', 'bol_awb_no', 'ship_date'])).max(4), reason: z.string().trim().min(3).max(1000),
}).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WhInboundState {
  enabled: boolean; required: string[]; fields: string[]; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class WhInboundService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getState(): Promise<WhInboundState> {
    return this.door.rawDoorR<WhInboundState>(Prisma.sql`SELECT wh_inbound_state() AS r`);
  }

  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WhInboundState> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.door.rawDoorR<WhInboundState>(
      Prisma.sql`SELECT admin_set_wh_inbound(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  /** GET /warehouse/inbound/report?site_id=&limit= */
  async report(auth: AuthContext, q: Query) {
    await this.access.requireModuleView(auth, 'warehouse');
    const site = oneParam(q, 'site_id'); const limitRaw = oneParam(q, 'limit');
    if (site !== undefined && !UUID.test(site)) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is an id.' }]);
    const limit = limitRaw === undefined ? 100 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 500.' }]);
    return this.door.rawDoorR<unknown>(Prisma.sql`SELECT wh_inbound_report(${site ?? null}::uuid, ${limit}::int) AS r`);
  }
}
