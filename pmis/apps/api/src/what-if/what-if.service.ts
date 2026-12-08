import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError, pgInfo } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { limit } from '../ops/ops-limits';

const adjustments = z.array(z.record(z.string(), z.unknown())).max(20);
const runSchema = z.object({
  freeze_id: uuidSchema.nullable().optional(),
  region_id: z.number().int().min(1).max(999999).nullable().optional(),
  adjustments,
}).strict();
const saveSchema = z.object({
  name: z.string(),
  note: z.string().nullable().optional(),
  freeze_id: uuidSchema.nullable().optional(),
  region_id: z.number().int().min(1).max(999999).nullable().optional(),
  adjustments,
  version: z.number().int().min(1).optional(),
}).strict();

/**
 * N-134 (migration 2681): the simulation and the saved scenarios. Every rule (the switch, the regions, the grant, the validation of each adjustment) lives in the
 * database functions; this layer only shapes the call. Nothing here writes to the plan.
 */
@Injectable()
export class WhatIfService {
  constructor(private readonly db: DbService, private readonly limiter: RateLimiter) {}

  /** A run materialises the full plan; cap it per user so it cannot be used to exhaust the database. The number is Settings > Security > Limits (rate.what_if_run_per_minute, 0 = no limit). */
  private async limit(auth: AuthContext): Promise<void> {
    const perMinute = limit('rate.what_if_run_per_minute');
    if (perMinute <= 0) return;
    const wait = await this.limiter.hit(`what-if-run:${auth.user.id}`, perMinute, 60_000);
    if (wait) throw problems.rateLimited(wait);
  }

  async run(auth: AuthContext, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(runSchema, body ?? {});
    return this.timed(Prisma.sql`SELECT what_if_run(${b.freeze_id ?? null}::uuid, ${JSON.stringify(b.adjustments)}::jsonb, ${b.region_id ?? null}::integer) AS j`);
  }

  async list(): Promise<unknown> {
    return this.call(Prisma.sql`SELECT what_if_scenarios_json() AS j`);
  }

  async get(id: string): Promise<unknown> {
    const sid = this.id(id);
    return this.call(Prisma.sql`SELECT what_if_scenario_get(${sid}::uuid) AS j`);
  }

  async save(auth: AuthContext, id: string | null, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const sid = id === null ? null : this.id(id);
    const b = parse(saveSchema, body ?? {});
    if (sid !== null && b.version === undefined) throw problems.validation([{ path: '/version', code: 'required', message: 'Send the version you read.' }]);
    return this.timed(Prisma.sql`SELECT what_if_scenario_save(${sid}::uuid, ${b.name}::text, ${b.note ?? null}::text, ${b.freeze_id ?? null}::uuid, ${b.region_id ?? null}::integer,
      ${JSON.stringify(b.adjustments)}::jsonb, ${b.version ?? null}::integer) AS j`);
  }

  async hide(id: string): Promise<void> {
    const sid = this.id(id);
    await this.call(Prisma.sql`SELECT what_if_scenario_hide(${sid}::uuid)::text AS j`);
  }

  private id(v: string): string {
    if (!uuidSchema.safeParse(v).success) throw problems.notFound();
    return v;
  }

  /**
   * A run or a save may take at most what_if.run_timeout_seconds (Settings > Security > Limits). The limit is PostgreSQL's own statement_timeout, set for this transaction only
   * and put back when the call ends; a call that is cancelled aborts the request transaction, which is rolled back, so nothing is left half done.
   */
  private async timed(sql: Prisma.Sql): Promise<unknown> {
    const ms = Math.max(1, Math.floor(limit('what_if.run_timeout_seconds'))) * 1000;
    const tx = this.db.tx;
    const prev = (await tx.$queryRaw<{ v: string }[]>`SELECT current_setting('statement_timeout') AS v`)[0]?.v ?? '0';
    await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(ms)}, true)`;
    const out = await this.call(sql);
    await tx.$queryRaw`SELECT set_config('statement_timeout', ${prev}, true)`;
    return out;
  }

  private async call(sql: Prisma.Sql): Promise<unknown> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
      return rows[0]?.j ?? null;
    } catch (e) {
      if (pgInfo(e)?.sqlstate === '57014') {
        throw problems.validation([{ path: '/', code: 'too_slow', message: 'The simulation took longer than the limit in Settings > Security > Limits. Narrow it to one region or one site, or fewer adjustments.' }], 'The simulation took too long.');
      }
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
