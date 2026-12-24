import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { runDbDoor } from '../platform/db-door';

type Json = Record<string, unknown>;
const reason = z.string().trim().min(3).max(2000);
const saveBody = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  moves: z.array(z.object({
    stage_code: z.string().trim().min(1).max(100),
    delta_days: z.number().int().min(-3650).max(3650),
  }).strict()).min(1).max(500),
  reason,
}).strict();
const decideBody = z.object({
  decision: z.enum(['approved', 'rejected']), reason,
}).strict();
const reasonBody = z.object({ reason }).strict();
const completionBody = z.object({
  enabled: z.boolean(), save: z.boolean(), compare: z.boolean(),
  approve: z.boolean(), apply: z.boolean(), outbox_events: z.boolean(),
  require_second_approver: z.boolean(), ai_suggestions: z.boolean().default(false), reason,
}).strict();

/**
 * Saved What-If scenarios for the site Gantt (item 80, migration 9700):
 * save/compare/approve/apply through the database doors; apply writes
 * planned dates only and refuses whole when the plan went stale.
 */
@Injectable()
export class WhatIfService {
  constructor(private readonly db: DbService) {}

  private door(sql: Prisma.Sql): Promise<Json> {
    return runDbDoor(this.db, 'what_if', sql, {});
  }

  list(siteId: string): Promise<Json> {
    parse(uuidSchema, siteId);
    return this.door(Prisma.sql`SELECT what_if_scenarios_json(${siteId}::uuid) AS r`);
  }

  save(siteId: string, raw: unknown): Promise<Json> {
    parse(uuidSchema, siteId);
    const b = parse(saveBody, raw);
    const payload = { id: b.id, site_id: siteId, name: b.name,
      description: b.description, moves: b.moves };
    return this.door(Prisma.sql`SELECT what_if_scenario_save(
      ${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  compare(id: string): Promise<Json> {
    parse(uuidSchema, id);
    return this.door(Prisma.sql`SELECT what_if_scenario_compare(${id}::uuid) AS r`);
  }

  decide(id: string, raw: unknown): Promise<Json> {
    parse(uuidSchema, id);
    const b = parse(decideBody, raw);
    return this.door(Prisma.sql`SELECT what_if_scenario_decide(
      ${id}::uuid, ${b.decision}::text, ${b.reason}::text) AS r`);
  }

  apply(id: string, raw: unknown): Promise<Json> {
    parse(uuidSchema, id);
    const b = parse(reasonBody, raw);
    return this.door(Prisma.sql`SELECT what_if_scenario_apply(
      ${id}::uuid, ${b.reason}::text) AS r`);
  }

  hide(id: string, raw: unknown): Promise<Json> {
    parse(uuidSchema, id);
    const b = parse(reasonBody, raw);
    return this.door(Prisma.sql`SELECT what_if_scenario_hide(
      ${id}::uuid, ${b.reason}::text) AS r`);
  }

  async completion(): Promise<Json> {
    return this.door(Prisma.sql`SELECT COALESCE(
      (SELECT value FROM settings WHERE key = 'what_if.completion'),
      '{"enabled": false, "save": true, "compare": true, "approve": true, "apply": true, "outbox_events": true, "require_second_approver": true, "ai_suggestions": false}'::jsonb) AS r`);
  }

  async saveCompletion(raw: unknown): Promise<Json> {
    const b = parse(completionBody, raw);
    const { reason: reasonText, ...value } = b;
    await this.door(Prisma.sql`SELECT admin_save_setting('what_if.completion'::text,
      'global'::text, NULL::text, NULL::text, NULL::text,
      ${JSON.stringify(value)}::jsonb, ${reasonText}::text, NULL::text) AS r`);
    return this.completion();
  }
}
