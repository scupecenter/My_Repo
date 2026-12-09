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
 * Warehouse completeness (a), contract 0.15.3430, migration 3430: quality inspection on receipt.
 *   getState() / setState()  setting warehouse.inspection (enabled false by default, inspect_retro, reject_reasons): System Admin, reason, step-up, If-Match, audited
 *   queue()                  the lines of posted receipts with what was inspected (pending, partial, done); read only, row-level security applies
 *   inspect()                accept / reject (part of) a line; a rejected quantity makes a draft negative ADJ through wh_create_movement. Needs the item master right.
 * The stock rules are not changed by the inspection itself.
 */
const putBody = z.object({
  enabled: z.boolean(), inspect_retro: z.boolean(), reject_reasons: z.array(z.string().trim().min(1).max(40)).max(30), reason: z.string().trim().min(3).max(1000),
}).strict();
const inspectBody = z.object({
  accepted: z.number().min(0).default(0), rejected: z.number().min(0).default(0), reason: z.string().trim().max(60).nullable().optional(), note: z.string().trim().max(1000).nullable().optional(), serials: z.array(z.string().trim().min(1).max(80)).max(5000).optional(),
}).strict().refine((b) => b.accepted + b.rejected > 0, { message: 'Accepted and rejected together are above zero.', path: ['accepted'] });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WhInspectionState {
  enabled: boolean; inspect_retro: boolean; reject_reasons: string[]; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class WhInspectionService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getState(): Promise<WhInspectionState> {
    return (await this.db.tx.$queryRaw<{ r: WhInspectionState }[]>(Prisma.sql`SELECT wh_inspection_state() AS r`))[0]!.r;
  }

  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WhInspectionState> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: WhInspectionState }[]>(
      Prisma.sql`SELECT admin_set_wh_inspection(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  async queue(q: Query) {
    const status = oneParam(q, 'status');
    if (status !== undefined && !['pending', 'partial', 'done'].includes(status)) throw problems.validation([{ path: '/status', code: 'invalid', message: 'status is pending, partial or done.' }]);
    const raw = oneParam(q, 'limit');
    const n = raw === undefined ? 200 : Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 1000) throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 1000.' }]);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT wh_inspection_queue(${status ?? null}::text, ${n}::int) AS r`))[0]!.r;
  }

  async inspect(auth: AuthContext, lineId: string, raw: unknown) {
    if (!UUID.test(lineId)) throw problems.validation([{ path: '/line_id', code: 'invalid', message: 'line_id is an id.' }]);
    const b = parse(inspectBody, raw);
    await this.access.requireAdmin('warehouse_items', 'edit');
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT admin_wh_inspect_line(${lineId}::uuid, ${b.accepted}::numeric, ${b.rejected}::numeric, ${b.reason ?? null}::text, ${b.note ?? null}::text, ${b.serials ?? null}::text[]) AS r`))[0]!.r;
  }
}
