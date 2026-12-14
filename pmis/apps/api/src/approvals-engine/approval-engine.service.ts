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
 * Engine F (migration 9920, contract 0.15.9920): one state/approval engine surface.
 * One switch (approvals.engine, OFF by default), named stages per area, one decision
 * record (approval_decisions, trigger-written), one inbox, quorum via the existing
 * approval_quorum_policies/votes (9120) hooked into wf_complete_hw/wf_reject.
 * Areas keep their own decision calls and permissions: nothing here approves or
 * widens who may. Writes use the one ETag convention (common/etag.ts): If-Match
 * required (428 missing, 412 stale), quoted integer version returned as ETag.
 */
const stage = z.object({
  area: z.string().trim().min(1).max(60), register_key: z.string().trim().min(1).max(60).nullable().optional(), seq: z.number().int().min(1).max(9),
  name_en: z.string().trim().min(1).max(120), name_ar: z.string().trim().max(120).default(''), rule: z.enum(['any_one', 'all_members', 'quorum']), is_active: z.boolean(),
}).strict();
const sod = z.object({
  enabled: z.boolean(),
  registers: z.array(z.string().trim().min(1).max(60)).max(200)
    .refine((v) => new Set(v).size === v.length, 'duplicate scope'),
  apply_to_admins: z.boolean(), break_glass_allowed: z.boolean(),
}).strict();
const putBody = z.object({
  enabled: z.boolean(), escalate_workdays: z.number().int().min(1).max(365).optional(),
  stages: z.array(stage).max(200), separation_of_duties: sod.optional(), reason: z.string().trim().min(3).max(1000),
}).strict();
const WHEN = z.string().refine((v) => !Number.isNaN(Date.parse(v)));

export interface ApprovalEngineState {
  enabled: boolean;
  escalate_workdays: number;
  separation_of_duties: { enabled: boolean; registers: string[]; apply_to_admins: boolean; break_glass_allowed: boolean };
  areas: { key: string; table: string; state_col: string; kind: 'level' | 'single' | 'bypass'; name_en: string; name_ar: string }[];
  stages: { area: string; register_key: string | null; seq: number; name_en: string; name_ar: string; rule: 'any_one' | 'all_members' | 'quorum'; is_active: boolean }[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class ApprovalEngineService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  /** Settings readers only: the state carries the separation-of-duties configuration. */
  async getState(): Promise<ApprovalEngineState> {
    await this.access.requireAdmin('settings', 'view');
    return (await this.db.tx.$queryRaw<{ r: ApprovalEngineState }[]>(Prisma.sql`SELECT approval_engine_state() AS r`))[0]!.r;
  }

  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ApprovalEngineState> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    if (body.separation_of_duties) {
      // Scopes are register keys plus the two named scopes; anything else is refused, never stored
      // (admin_set_approval_engine repeats the check for direct SQL callers).
      const rows = await this.db.tx.$queryRaw<{ register_key: string }[]>(
        Prisma.sql`SELECT register_key FROM public.register_definitions`);
      const known = new Set(['workflow_tasks', 'site_creation', ...rows.map((r) => r.register_key)]);
      const unknown = body.separation_of_duties.registers.filter((k) => !known.has(k));
      if (unknown.length > 0) {
        throw problems.validation([{
          path: '/separation_of_duties/registers', code: 'unknown_scope',
          message: `Unknown separation-of-duties scope: ${unknown.join(', ')}.`,
        }]);
      }
    }
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: ApprovalEngineState }[]>(
      Prisma.sql`SELECT admin_set_approval_engine(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  async decisions(q: Query) {
    await this.access.requireRegions('approvals', 'view');
    const area = oneParam(q, 'area'); const reg = oneParam(q, 'register_key'); const subject = oneParam(q, 'subject_id');
    const before = oneParam(q, 'before'); const limitRaw = oneParam(q, 'limit');
    if (before !== undefined && !WHEN.safeParse(before).success) throw problems.validation([{ path: '/before', code: 'invalid', message: 'before is a date and time.' }]);
    const limit = limitRaw === undefined ? 50 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 200.' }]);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT approval_decisions_list(${area ?? null}::text, ${reg ?? null}::text, ${subject ?? null}::text, ${before ?? null}::timestamptz, ${limit}::int) AS r`))[0]!.r;
  }

  /** One inbox over workflow tasks and quorum subjects waiting on the caller (delegation already resolved). */
  async inbox(q: Query) {
    const limitRaw = oneParam(q, 'limit');
    const limit = limitRaw === undefined ? 50 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 200.' }]);
    return (await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT approval_inbox_json(${limit}::int) AS r`))[0]!.r;
  }

  /** Admin run-now for the approval_escalation scheduler tick (also registered in job_registry). */
  async escalationTick(auth: AuthContext): Promise<{ notified: number }> {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const r = (await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT approval_escalation_tick() AS n`))[0]!;
    return { notified: Number(r.n) };
  }
}
