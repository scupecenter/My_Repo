import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { levelWbsSchedule, type LevelWbsNode } from './pmo-wbs-levelling';
import { analyseWbs, wbsDependencyCycle, type WbsGraphEdge, type WbsGraphNode } from './pmo-wbs-graph';
import { DEFAULT_WBS_STRUCTURES_SETTINGS, wbsStructuresSettingsErrors } from './pmo-wbs-structures';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const nodeSchema = z.object({
  parent_id: uuidSchema.nullable().optional(),
  code: z.string(),
  name: z.string(),
  name_ar: z.string().nullable().optional(),
  milestone_code: z.string().nullable().optional(),
  planned_start: dateSchema.nullable().optional(),
  duration_days: z.number().int(),
  effort_days: z.number().int().optional(),
  skill_code: z.string().nullable().optional(),
  status: z.enum(['planned', 'active', 'done', 'on_hold']).optional(),
  actual_start: dateSchema.nullable().optional(),
  actual_finish: dateSchema.nullable().optional(),
  version: z.number().int().min(1).optional(),
}).strict();
const dependencySchema = z.object({
  from_node_id: uuidSchema,
  to_node_id: uuidSchema,
  kind: z.enum(['FS', 'SS', 'FF', 'SF']).optional(),
  lag_days: z.number().int().min(-365).max(365).optional(),
}).strict();
const simulateSchema = z.object({
  baseline_version_id: uuidSchema.nullable().optional(),
  scenario_id: uuidSchema.nullable().optional(),
  adjustments: z.array(z.record(z.string(), z.unknown())).max(20).optional(),
}).strict();
const levelSchema = z.object({
  baseline_version_id: uuidSchema.nullable().optional(),
  horizon_weeks: z.number().int().min(1).max(26).optional(),
}).strict();

/**
 * PMO-06 (migration 9648): the hierarchical WBS, the critical path, the what-if simulation and the resource-levelled preview. Every rule (the switch,
 * the regions, the grant, the validation of each node, dependency and adjustment, the working-day math) lives in the database functions; this layer only
 * shapes the call. A simulation never writes the plan; the level moves are suggestions only.
 */
@Injectable()
export class PmoWbsService {
  constructor(private readonly db: DbService, private readonly limiter: RateLimiter) {}

  /** A run materialises the schedule; cap it per user so it cannot be used to exhaust the database. */
  private async limit(auth: AuthContext): Promise<void> {
    const wait = await this.limiter.hit(`pmo-wbs-run:${auth.user.id}`, 10, 60_000);
    if (wait) throw problems.rateLimited(wait);
  }

  async tree(site: string): Promise<unknown> {
    return this.call(Prisma.sql`SELECT pmo_wbs_nodes_json(${site}::uuid) AS j`);
  }

  async saveNode(site: string, id: string | null, body: unknown): Promise<unknown> {
    const b = parse(nodeSchema, body ?? {});
    if (id !== null && b.version === undefined) throw problems.validation([{ path: '/version', code: 'required', message: 'Send the version you read.' }]);
    return this.call(Prisma.sql`SELECT pmo_wbs_node_save(${site}::uuid, ${id}::uuid, ${b.parent_id ?? null}::uuid, ${b.code}::text,
      ${b.name}::text, ${b.name_ar ?? null}::text, ${b.milestone_code ?? null}::text, ${b.planned_start ?? null}::date,
      ${b.duration_days}::integer, ${b.effort_days ?? 0}::integer, ${b.skill_code ?? null}::text, ${b.status ?? 'planned'}::text,
      ${b.actual_start ?? null}::date, ${b.actual_finish ?? null}::date, ${b.version ?? null}::integer) AS j`);
  }

  async hideNode(id: string): Promise<void> {
    await this.call(Prisma.sql`SELECT pmo_wbs_node_hide(${id}::uuid)::text AS j`);
  }

  async saveDependency(site: string, body: unknown): Promise<unknown> {
    const b = parse(dependencySchema, body ?? {});
    // Cycle detection is the one graph engine's (#4028), over the permission-filtered tree.
    const tree = (await this.tree(site)) as { nodes: WbsGraphNode[]; dependencies: WbsGraphEdge[] };
    const cycle = wbsDependencyCycle(tree.nodes, tree.dependencies, {
      from_node_id: b.from_node_id, to_node_id: b.to_node_id, kind: b.kind ?? 'FS', lag_days: b.lag_days ?? 0,
    });
    if (cycle) {
      throw problems.validation([
        { path: '/to_node_id', code: 'cycle', message: `This dependency would close a cycle: ${cycle.join(' -> ')}` },
      ]);
    }
    return this.call(Prisma.sql`SELECT pmo_wbs_dependency_save(${site}::uuid, ${b.from_node_id}::uuid, ${b.to_node_id}::uuid,
      ${b.kind ?? 'FS'}::text, ${b.lag_days ?? 0}::integer) AS j`);
  }

  async hideDependency(id: string): Promise<void> {
    await this.call(Prisma.sql`SELECT pmo_wbs_dependency_hide(${id}::uuid)::text AS j`);
  }

  async cpm(site: string, baselineVersion: string | undefined): Promise<unknown> {
    const cpm = (await this.call(Prisma.sql`SELECT pmo_wbs_cpm(${site}::uuid, ${baselineVersion ?? null}::uuid) AS j`)) as Record<string, unknown>;
    // Order, cycle and the critical duration+lag chain come from the one graph engine;
    // the CPM dates/float above stay the working-day domain layer over that graph.
    const tree = (await this.tree(site)) as { nodes: WbsGraphNode[]; dependencies: WbsGraphEdge[] };
    return { ...cpm, graph: analyseWbs(tree.nodes, tree.dependencies) };
  }

  async simulate(auth: AuthContext, site: string, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(simulateSchema, body ?? {});
    return this.call(Prisma.sql`SELECT pmo_wbs_simulate(${site}::uuid, ${b.baseline_version_id ?? null}::uuid,
      ${JSON.stringify(b.adjustments ?? [])}::jsonb, ${b.scenario_id ?? null}::uuid) AS j`);
  }

  async level(auth: AuthContext, site: string, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(levelSchema, body ?? {});
    const preview = (await this.call(Prisma.sql`SELECT pmo_wbs_level_preview(${site}::uuid, ${b.baseline_version_id ?? null}::uuid,
      ${b.horizon_weeks ?? null}::integer) AS j`)) as {
        site_id: string; site_code: string;
        levelling_enabled: boolean; max_moves: number; horizon_weeks: number; weeks: string[];
        skills: { skill: string; capacity_days: number }[]; nodes: LevelWbsNode[];
      };
    if (!preview.levelling_enabled) return preview;
    const moves = levelWbsSchedule(preview, preview.max_moves ?? 20);
    return { ...preview, moves, levelled: true };
  }

  // --- WBS structures (9921): dictionary, coding, OBS/CBS/RBS/RACI, control accounts ---
  async structuresSettings(): Promise<unknown> {
    return this.call(Prisma.sql`SELECT pmo_wbs_structures_settings_state() AS j`);
  }
  async saveStructuresSettings(body: unknown): Promise<unknown> {
    const b = parse(z.object({ settings: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000),
      version: z.number().int().optional() }).strict(), body ?? {});
    const d = DEFAULT_WBS_STRUCTURES_SETTINGS;
    const merged = { ...d, ...b.settings,
      coding: { ...d.coding, ...(b.settings.coding as object ?? {}) },
      workflow: { ...d.workflow, ...(b.settings.workflow as object ?? {}) },
      notify: { ...d.notify, ...(b.settings.notify as object ?? {}) } };
    const errs = wbsStructuresSettingsErrors(merged);
    if (errs.length) throw problems.validation(errs.map((e) => ({ path: `/settings/${e}`, code: 'invalid', message: 'The WBS structures settings are not well formed.' })));
    return this.call(Prisma.sql`SELECT admin_set_pmo_wbs_structures_settings(${JSON.stringify(merged)}::jsonb, ${b.reason}::text, ${b.version ?? null}::integer) AS j`);
  }
  async structures(site: string): Promise<unknown> {
    return this.call(Prisma.sql`SELECT pmo_structure_nodes_json(${site}::uuid) AS j`);
  }
  async saveStructureNode(site: string, body: unknown): Promise<unknown> {
    const b = parse(z.object({ node: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict(), body ?? {});
    return this.call(Prisma.sql`SELECT pmo_structure_node_save(${site}::uuid, ${JSON.stringify(b.node)}::jsonb, ${b.reason}::text) AS j`);
  }
  async dictionary(site: string): Promise<unknown> {
    return this.call(Prisma.sql`SELECT pmo_wbs_dictionary_json(${site}::uuid) AS j`);
  }
  async saveNodeStructure(site: string, id: string, body: unknown): Promise<unknown> {
    const b = parse(z.object({ structure: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict(), body ?? {});
    return this.call(Prisma.sql`SELECT pmo_wbs_node_structure_save(${site}::uuid, ${id}::uuid, ${JSON.stringify(b.structure)}::jsonb, ${b.reason}::text) AS j`);
  }
  async saveControlAccount(site: string, body: unknown): Promise<unknown> {
    const b = parse(z.object({ account: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict(), body ?? {});
    return this.call(Prisma.sql`SELECT pmo_control_account_save(${site}::uuid, ${JSON.stringify(b.account)}::jsonb, ${b.reason}::text) AS j`);
  }
  async codingNext(site: string, parent: string | undefined): Promise<unknown> {
    return this.call(Prisma.sql`SELECT pmo_wbs_coding_next(${site}::uuid, ${parent ?? null}::uuid) AS j`);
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
