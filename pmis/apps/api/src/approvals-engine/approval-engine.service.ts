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
 * ENG-23 shared approval engine (contract 0.15.3000, migration 3000). One switch (setting approvals.engine, OFF by default), the named stages of each approval
 * area (optionally per register) and one record of every decision, written by database triggers on the tables of the areas while the switch is on.
 * The areas keep their own decision calls, permission checks and states: nothing here approves, rejects or changes who may. The interface other code uses:
 *   getState()      the switch, the known areas (key, table, kind) and the stages
 *   setState()      System Admin (or an all-regions settings delegate): switch and stage list, reason, step-up, If-Match, one audit row
 *   decisions()     the record, newest first, filtered by area, register or subject; needs `approvals` view and returns only the caller's regions
 * A new approval area is added in approval_areas() (database) and gets one trigger; no other code changes.
 */
const stage = z.object({
  area: z.string().trim().min(1).max(60), register_key: z.string().trim().min(1).max(60).nullable().optional(), seq: z.number().int().min(1).max(9),
  name_en: z.string().trim().min(1).max(120), name_ar: z.string().trim().max(120).default(''), rule: z.enum(['any_one', 'all_members']), is_active: z.boolean(),
}).strict();
const putBody = z.object({ enabled: z.boolean(), stages: z.array(stage).max(200), reason: z.string().trim().min(3).max(1000) }).strict();
const WHEN = z.string().refine((v) => !Number.isNaN(Date.parse(v)));

export interface ApprovalEngineState {
  enabled: boolean;
  areas: { key: string; table: string; state_col: string; kind: 'level' | 'single' | 'bypass'; name_en: string; name_ar: string }[];
  stages: { area: string; register_key: string | null; seq: number; name_en: string; name_ar: string; rule: 'any_one' | 'all_members'; is_active: boolean }[];
  updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class ApprovalEngineService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getState(): Promise<ApprovalEngineState> {
    return (await this.db.tx.$queryRaw<{ r: ApprovalEngineState }[]>(Prisma.sql`SELECT approval_engine_state() AS r`))[0]!.r;
  }

  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ApprovalEngineState> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: ApprovalEngineState }[]>(
      Prisma.sql`SELECT admin_set_approval_engine(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  /** GET /approval-engine/decisions?area=&register_key=&subject_id=&before=&limit= */
  async decisions(q: Query) {
    await this.access.requireRegions('approvals', 'view');
    const area = oneParam(q, 'area'); const reg = oneParam(q, 'register_key'); const subject = oneParam(q, 'subject_id');
    const before = oneParam(q, 'before'); const limitRaw = oneParam(q, 'limit');
    if (before !== undefined && !WHEN.safeParse(before).success) throw problems.validation([{ path: '/before', code: 'invalid', message: 'before is a date and time.' }]);
    const limit = limitRaw === undefined ? 50 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 200.' }]);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT approval_decisions_list(${area ?? null}::text, ${reg ?? null}::text, ${subject ?? null}::text, ${before ?? null}::timestamptz, ${limit}::int) AS r`))[0]!.r;
  }
}
