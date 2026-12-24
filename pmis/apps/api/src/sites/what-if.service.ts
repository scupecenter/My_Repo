import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { runDbDoor } from '../platform/db-door';
import { buildWhatIfAbCard, buildWhatIfInsights, type WhatIfInsightSettings } from './what-if-insights';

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
  change_request_id: z.string().uuid().optional(),
  steering_decision_id: z.string().uuid().optional(),
}).strict();
const reasonBody = z.object({ reason }).strict();
const completionBody = z.object({
  enabled: z.boolean(), save: z.boolean(), compare: z.boolean(),
  approve: z.boolean(), apply: z.boolean(), outbox_events: z.boolean(),
  require_second_approver: z.boolean(), ai_suggestions: z.boolean().default(false),
  ai_draft_scenario: z.boolean().default(false), ai_compare_explain: z.boolean().default(false),
  ai_conflict_risk: z.boolean().default(false),
  ai_verification_governance: z.boolean().default(false),
  adapters: z.boolean().default(false), change_control: z.boolean().default(false),
  steering_decisions: z.boolean().default(false), reason,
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

  async compare(id: string): Promise<Json> {
    parse(uuidSchema, id);
    const card = await this.door(
      Prisma.sql`SELECT what_if_scenario_compare(${id}::uuid) AS r`);
    const settings = (await this.completion()) as WhatIfInsightSettings;
    // insight_inputs is the adapters' raw register reading (team load, EVM
    // money, vehicle bookings): it feeds the insight card server-side and
    // is never returned to the client (external blocking).
    const { insight_inputs, ...publicCard } = card; void insight_inputs;
    return { ...publicCard, insights: buildWhatIfInsights(card, settings) };
  }

  async compareAb(aId: string, bId: string): Promise<Json> {
    parse(uuidSchema, aId); parse(uuidSchema, bId);
    const [a, b] = await Promise.all([
      this.door(Prisma.sql`SELECT what_if_scenario_compare(${aId}::uuid) AS r`),
      this.door(Prisma.sql`SELECT what_if_scenario_compare(${bId}::uuid) AS r`),
    ]);
    const settings = (await this.completion()) as WhatIfInsightSettings;
    return buildWhatIfAbCard(a, b, settings) as unknown as Json;
  }

  async simulate(id: string, raw: unknown): Promise<Json> {
    parse(uuidSchema, id);
    const b = parse(reasonBody, raw);
    const card = await this.door(Prisma.sql`SELECT what_if_scenario_simulate(
      ${id}::uuid, ${b.reason}::text) AS r`);
    const settings = (await this.completion()) as WhatIfInsightSettings;
    const { insight_inputs, ...publicCard } = card; void insight_inputs;
    return { ...publicCard, insights: buildWhatIfInsights(card, settings) };
  }

  async decide(id: string, raw: unknown): Promise<Json> {
    parse(uuidSchema, id);
    const b = parse(decideBody, raw);
    if (b.change_request_id || b.steering_decision_id) {
      await this.door(Prisma.sql`SELECT what_if_scenario_governance(
        ${id}::uuid, ${b.change_request_id ?? null}::uuid,
        ${b.steering_decision_id ?? null}::uuid, ${b.reason}::text) AS r`);
    }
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
      '{"enabled": false, "save": false, "compare": false, "approve": false, "apply": false, "outbox_events": false, "require_second_approver": true, "ai_suggestions": false, "ai_draft_scenario": false, "ai_compare_explain": false, "ai_conflict_risk": false, "ai_verification_governance": false, "adapters": false, "change_control": false, "steering_decisions": false}'::jsonb) AS r`);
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
