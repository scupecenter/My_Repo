import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';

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

  /** A run materialises the full plan; cap it per user so it cannot be used to exhaust the database. */
  private async limit(auth: AuthContext): Promise<void> {
    const wait = await this.limiter.hit(`what-if-run:${auth.user.id}`, 10, 60_000);
    if (wait) throw problems.rateLimited(wait);
  }

  async run(auth: AuthContext, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(runSchema, body ?? {});
    return this.call(Prisma.sql`SELECT what_if_run(${b.freeze_id ?? null}::uuid, ${JSON.stringify(b.adjustments)}::jsonb, ${b.region_id ?? null}::integer) AS j`);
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
    return this.call(Prisma.sql`SELECT what_if_scenario_save(${sid}::uuid, ${b.name}::text, ${b.note ?? null}::text, ${b.freeze_id ?? null}::uuid, ${b.region_id ?? null}::integer,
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

  private async call(sql: Prisma.Sql): Promise<unknown> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
      return rows[0]?.j ?? null;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
