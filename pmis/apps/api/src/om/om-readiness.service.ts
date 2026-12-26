import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems, ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { DbDoorService } from '../platform/db-door';

const criterion = z.object({
  key: z.string().min(1).max(80),
  category: z.string().max(80).optional(),
  severity: z.enum(['blocker', 'conditional', 'cosmetic']),
  status: z.enum(['pass', 'fail', 'na']),
  owner: z.string().max(200).optional(),
  due_at: z.string().max(40).optional(),
  waiver_approved: z.boolean().optional(),
  waiver_reason: z.string().max(1000).optional(),
}).strict();

const recordBody = z.object({
  source_ref: z.string().min(1).max(200),
  region_id: z.number().int().min(1),
  site_code: z.string().min(1).max(60),
  discipline: z.enum(['CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE']),
  trigger_type: z.enum(['PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL']),
  criteria: z.array(criterion).min(1).max(200),
  assessed_at: z.string().max(40).optional(),
}).strict();

const hypercareExitBody = z.object({
  hypercare_id: z.string().uuid(),
  critical_open: z.number().int().min(0),
  uptime_pct: z.number().min(0).max(100).nullable().optional(),
  exited_at: z.string().max(40).optional(),
}).strict();

const slaBody = z.object({
  source_ref: z.string().min(1).max(200),
  region_id: z.number().int().min(1),
  site_code: z.string().max(60).optional(),
  priority: z.enum(['P1', 'P2', 'P3', 'P4']),
  hypercare: z.boolean().optional(),
  opened_at: z.string().min(1).max(40),
  first_ack_at: z.string().max(40).nullable().optional(),
  restored_at: z.string().max(40).nullable().optional(),
  paused_minutes: z.number().min(0).optional(),
}).strict();

const indicatorsQuery = z.object({
  region_id: z.coerce.number().int().min(1).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();

/**
 * Operational Readiness + Hypercare + SLA (999728): the Go/Conditional
 * Go/No-Go gate before PAC/HOTO, the Hypercare window it opens, the SLA
 * clock (P1-P4, tightened in Hypercare) and the readiness indicators.
 * All figures come from the SQL doors; external guests never reach them.
 */
@Injectable()
export class OmReadinessService {
  constructor(private readonly door: DbDoorService) {}

  private internal(auth: AuthContext): void {
    if (auth.state.externalGuest || auth.state.guest || auth.state.pending) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'Operational readiness is internal only.',
      });
    }
  }

  private async ready(): Promise<boolean> {
    try {
      const r = await this.door.queryRows<{ ok: boolean }[]>`
        SELECT (to_regprocedure('public.om_readiness_json(integer,date,date)') IS NOT NULL
          AND coalesce((public.om_readiness_settings() ->> 'enabled')::boolean, false)) AS ok`;
      return r[0]?.ok === true;
    } catch { return false; }
  }

  private async requireReady(): Promise<void> {
    if (!(await this.ready())) {
      throw problems.validation([{
        path: '/om_readiness', code: 'invalid',
        message: 'Operational readiness is off in Settings > Operations > O&M readiness and SLA.',
      }]);
    }
  }

  async record(auth: AuthContext, body: unknown) {
    this.internal(auth);
    await this.requireReady();
    const p = parse(recordBody, body);
    const payload = { ...p, assessed_by: auth.user.id };
    const r = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`
      SELECT om_readiness_record(${JSON.stringify(payload)}::jsonb) AS r`);
    return r[0]?.r;
  }

  async hypercareExit(auth: AuthContext, body: unknown) {
    this.internal(auth);
    await this.requireReady();
    const p = parse(hypercareExitBody, body);
    const payload = { ...p, exited_by: auth.user.id };
    const r = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`
      SELECT om_hypercare_exit(${JSON.stringify(payload)}::jsonb) AS r`);
    return r[0]?.r;
  }

  async slaRecord(auth: AuthContext, body: unknown) {
    this.internal(auth);
    await this.requireReady();
    const p = parse(slaBody, body);
    const r = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`
      SELECT om_sla_record(${JSON.stringify(p)}::jsonb) AS r`);
    return r[0]?.r;
  }

  async indicators(auth: AuthContext, query: unknown) {
    this.internal(auth);
    await this.requireReady();
    const p = parse(indicatorsQuery, query);
    const r = await this.door.queryRows<{ r: unknown }[]>(Prisma.sql`
      SELECT om_readiness_json(${p.region_id ?? null}::int,
        ${p.from ?? null}::date, ${p.to ?? null}::date) AS r`);
    return r[0]?.r;
  }
}
