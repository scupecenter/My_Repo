import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { problems } from '../common/problem';
import { parse, roleAssignmentShape, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { levelWbsSchedule, type LevelWbsNode } from './pmo-wbs-levelling';
import { analyseWbs, wbsDependencyCycle, wbsImpact, type WbsGraphEdge, type WbsGraphNode } from '../engines/wbs-graph';
import { DEFAULT_WBS_STRUCTURES_SETTINGS, nextWbsCode, raciErrors, wbsDepth, wbsStructuresSettingsErrors, type CodingSettings, type RaciEntry } from './pmo-wbs-structures';
import {
  assessPlcGoverningDateChange, assessPlcTaskCompletion,
  assertPlcSequenceLink, assertPlcSequencePublishable, plcCriticalPath, plcWbsRollup,
  assertPlcTask, assertPlcWbsBaselineChange, assertPlcWbsPackage, assertPlcWorkflowAutomation,
  assertPlcWorkflowPublishable, assertPlcWorkflowTransition, assertPlcWorkflowTransitionAllowed,
  assertPlcWorkflowVersionUse, reopenPlcTask, resolvePlcTaskContext, validatePlcSequenceGraph,
} from './plc-wbs-sequence-rules';
import {
  assessInit03AiDraft, decideInit03AiDraft, init03AiDraftSettingsFromStored,
  type Init03Action, type Init03Role,
} from './init03-ai-draft.rules';
import { assertSinglePlcBinding, validatePlcWbsAssignment } from './plc-wbs-assignment';
import {
  canPromote, LAUNCH_SCENARIO_LABELS, readinessBand, readinessPct, scenarioDeltas, scenarioScores,
  type ScenarioMetrics,
} from './launch-scenario.rules';

const mirrorOk = (v: unknown): unknown => (v === undefined ? true : v);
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
// PLC-031/034/035/036 previews: compute only, never write the plan.
const plcTaskContextSchema = z.object({
  project_id: uuidSchema,
  copy_stage_codes: z.array(z.string().trim().min(1).max(80)).min(1).max(64),
  origin: z.object({
    kind: z.enum(['stage', 'wbs_package', 'template', 'milestone', 'gate_condition']),
    origin_id: z.string().trim().min(1).max(200),
    project_id: uuidSchema,
    stage_code: z.string().trim().min(1).max(80),
    wbs_package_id: uuidSchema.nullable().optional(),
    wbs_package_project_id: uuidSchema.nullable().optional(),
  }).strict(),
  explicit_stage_code: z.string().trim().min(1).max(80).nullable().optional(),
  explicit_wbs_package_id: uuidSchema.nullable().optional(),
}).strict();
// INIT-03/INIT-AI: optional AI draft assessed inside the sequence
// preview. Compute only; the actor is the authenticated user and the
// draft is never official entry (see init03-ai-draft.rules.ts).
const init03Scalar = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]);
const init03DraftSchema = z.object({
  project_id: z.string().trim().min(1).max(100),
  schedule_shift_days: z.number().min(-3650).max(3650).optional(),
  existing_ids: z.array(z.string().trim().min(1).max(200)).max(2000).optional(),
  assignments: z.array(z.object({
    ...roleAssignmentShape,
    actions: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  }).strict()).max(200),
  items: z.array(z.object({
    id: z.string().trim().min(1).max(200),
    kind: z.enum(['task', 'milestone', 'wbs_node', 'sequence_link', 'workflow_transition']),
    placement: z.object({
      project_id: z.string().trim().min(1).max(100),
      stage_code: z.string().trim().min(1).max(80),
      wbs_package_id: z.string().trim().min(1).max(100).nullable().optional(),
      parent_id: z.string().trim().min(1).max(200).nullable().optional(),
    }).strict(),
    values: z.record(z.string(), init03Scalar),
    attributes: z.record(z.string(), init03Scalar).optional(),
    relations: z.array(z.object({
      type: z.string().trim().min(1).max(80),
      target_id: z.string().trim().min(1).max(200),
    }).strict()).max(100).optional(),
    owner_id: z.string().trim().min(1).max(100),
    assignee_ids: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
    planned_start: z.string().trim().max(40).nullable().optional(),
    planned_finish: z.string().trim().max(40).nullable().optional(),
    dependencies: z.array(z.object({
      from_id: z.string().trim().min(1).max(200),
      type: z.enum(['FS', 'SS', 'FF', 'SF']),
      lag_days: z.number().min(-365).max(365),
    }).strict()).max(100).optional(),
    verification_criteria: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
    verifier_id: z.string().trim().min(1).max(100).nullable().optional(),
    workflow_from: z.string().trim().min(1).max(80).nullable().optional(),
    workflow_to: z.string().trim().min(1).max(80).nullable().optional(),
    workflow_roles: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    touches_frozen_baseline: z.boolean().optional(),
    change_request_id: z.string().trim().min(1).max(100).nullable().optional(),
    sources: z.array(z.object({
      ref: z.string().trim().min(1).max(500),
      title: z.string().trim().max(500).optional(),
      retrieved_at: z.string().trim().max(40).optional(),
    }).strict()).max(50),
    confidence: z.number().min(0).max(1),
    current: z.record(z.string(), init03Scalar).nullable().optional(),
  }).strict()).min(1).max(200),
}).strict();
const launchScenarioPreviewSchema = z.object({
  material_lines: z.array(z.object({
    required: z.number().min(0), delivered: z.number().min(0),
  }).strict()).max(2000).optional(),
  scenarios: z.array(z.object({
    code: z.string().trim().min(1).max(80),
    cost: z.number().nullable().optional(),
    finish_date: dateSchema.nullable().optional(),
    site_count: z.number().int().min(0).nullable().optional(),
    risk_score: z.number().nullable().optional(),
    benefit_score: z.number().nullable().optional(),
    status: z.string().trim().min(1).max(40).optional(),
  }).strict()).min(1).max(50),
  baseline_code: z.string().trim().min(1).max(80).optional(),
  can_approve: z.boolean().optional(),
}).strict();
const plcSequencePreviewSchema = z.object({
  mirror_preview: z.record(z.string(), z.unknown()).optional(),
  nodes: z.array(z.object({
    id: z.string().trim().min(1).max(200),
    stage_code: z.string().trim().min(1).max(80),
    duration_days: z.number().min(0).max(3650),
    owner_id: z.string().trim().min(1).max(200),
  }).strict()).min(1).max(500),
  links: z.array(z.object({
    from_id: z.string().trim().min(1).max(200),
    to_id: z.string().trim().min(1).max(200),
    type: z.enum(['FS', 'SS', 'FF', 'SF']),
    lag_days: z.number().min(-365).max(365),
  }).strict()).max(2000),
  calendar: z.object({
    timezone: z.string().trim().min(1).max(80),
    working_weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    holidays: z.array(dateSchema).max(366),
  }).strict(),
  date_constraints: z.array(z.object({
    node_id: z.string().trim().min(1).max(200),
    kind: z.enum(['not_before', 'not_after']),
    date: z.string().trim().min(1).max(40),
  }).strict()).max(500).optional(),
  // Optional PLC-030/033/037 preview facts judged on this same preview door.
  wbs_nodes: z.array(z.object({
    id: z.string().trim().min(1).max(200),
    parent_id: z.string().trim().min(1).max(200).nullable(),
    progress: z.number().min(0).max(100), cost: z.number().min(0),
  }).strict()).max(2000).optional(),
  task_completion: z.object({
    evidence_required: z.boolean(), evidence_verified: z.boolean(),
    review_required: z.boolean(), review_passed: z.boolean(),
  }).strict().optional(),
  governing_date_change: z.object({
    affected_successors: z.array(z.string().max(200)).max(500),
    affected_milestones: z.array(z.string().max(200)).max(500),
    affected_gates: z.array(z.string().max(200)).max(500),
    impact_previewed_before_save: z.boolean(),
    exceeds_tolerance: z.boolean(), material_impact: z.boolean(),
    approved: z.boolean(),
  }).strict().optional(),
  ai_draft: init03DraftSchema.optional(),
}).strict();

/**
 * PMO-06 (migration 9648): the hierarchical WBS, the critical path, the what-if simulation and the resource-levelled preview. Every rule (the switch,
 * the regions, the grant, the validation of each node, dependency and adjustment, the working-day math) lives in the database functions; this layer only
 * shapes the call. A simulation never writes the plan; the level moves are suggestions only.
 */
@Injectable()
export class PmoWbsService extends DoorService {
  private readonly log = new Logger(PmoWbsService.name);
  constructor(db: DbService, private readonly limiter: RateLimiter) {
    super(db);
  }

  /** A run materialises the schedule; cap it per user so it cannot be used to exhaust the database. */
  private async limit(auth: AuthContext): Promise<void> {
    const wait = await this.limiter.hit(`pmo-wbs-run:${auth.user.id}`, 10, 60_000);
    if (wait) throw problems.rateLimited(wait);
  }

  async tree(site: string): Promise<unknown> {
    const tree = await this.callJ(Prisma.sql`SELECT pmo_wbs_nodes_json(${site}::uuid) AS j`) as Record<string, unknown>;
    const coding = await this.codingSettings();
    const nodes = Array.isArray(tree.nodes) ? tree.nodes as Record<string, unknown>[] : [];
    return { ...tree, nodes: nodes.map((n) => ({
      ...n, depth: typeof n.code === 'string' ? wbsDepth(n.code, coding) : null })) };
  }
  private async codingSettings(): Promise<CodingSettings> {
    const state = await this.structuresSettings().catch((e: unknown) => { this.log.warn(`wbs structures settings read failed, coding defaults apply: ${e instanceof Error ? e.message : 'error'}`); return null; }) as Record<string, unknown> | null;
    const settings = (state?.settings ?? state ?? {}) as Record<string, unknown>;
    const coding = (settings.coding ?? {}) as Partial<CodingSettings>;
    return { ...DEFAULT_WBS_STRUCTURES_SETTINGS.coding, ...coding };
  }

  async saveNode(site: string, id: string | null, body: unknown): Promise<unknown> {
    const b = parse(nodeSchema, body ?? {});
    if (id !== null && b.version === undefined) throw problems.validation([{ path: '/version', code: 'required', message: 'Send the version you read.' }]);
    return this.callJ(Prisma.sql`SELECT pmo_wbs_node_save(${site}::uuid, ${id}::uuid, ${b.parent_id ?? null}::uuid, ${b.code}::text,
      ${b.name}::text, ${b.name_ar ?? null}::text, ${b.milestone_code ?? null}::text, ${b.planned_start ?? null}::date,
      ${b.duration_days}::integer, ${b.effort_days ?? 0}::integer, ${b.skill_code ?? null}::text, ${b.status ?? 'planned'}::text,
      ${b.actual_start ?? null}::date, ${b.actual_finish ?? null}::date, ${b.version ?? null}::integer) AS j`);
  }

  async hideNode(id: string): Promise<void> {
    await this.callJ(Prisma.sql`SELECT pmo_wbs_node_hide(${id}::uuid)::text AS j`);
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
    return this.callJ(Prisma.sql`SELECT pmo_wbs_dependency_save(${site}::uuid, ${b.from_node_id}::uuid, ${b.to_node_id}::uuid,
      ${b.kind ?? 'FS'}::text, ${b.lag_days ?? 0}::integer) AS j`);
  }

  async hideDependency(id: string): Promise<void> {
    await this.callJ(Prisma.sql`SELECT pmo_wbs_dependency_hide(${id}::uuid)::text AS j`);
  }

  async cpm(site: string, baselineVersion: string | undefined): Promise<unknown> {
    const cpm = (await this.callJ(Prisma.sql`SELECT pmo_wbs_cpm(${site}::uuid, ${baselineVersion ?? null}::uuid) AS j`)) as Record<string, unknown>;
    // Order, cycle and the critical duration+lag chain come from the one graph engine;
    // the CPM dates/float above stay the working-day domain layer over that graph.
    const tree = (await this.tree(site)) as { nodes: WbsGraphNode[]; dependencies: WbsGraphEdge[] };
    const graph = analyseWbs(tree.nodes, tree.dependencies);
    return { ...cpm, graph: { ...graph,
      impact: Object.fromEntries(graph.critical_path.map((id) => [id, wbsImpact(tree.nodes, tree.dependencies, id)])) } };
  }

  async simulate(auth: AuthContext, site: string, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(simulateSchema, body ?? {});
    return this.callJ(Prisma.sql`SELECT pmo_wbs_simulate(${site}::uuid, ${b.baseline_version_id ?? null}::uuid,
      ${JSON.stringify(b.adjustments ?? [])}::jsonb, ${b.scenario_id ?? null}::uuid) AS j`);
  }

  async level(auth: AuthContext, site: string, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(levelSchema, body ?? {});
    const preview = (await this.callJ(Prisma.sql`SELECT pmo_wbs_level_preview(${site}::uuid, ${b.baseline_version_id ?? null}::uuid,
      ${b.horizon_weeks ?? null}::integer) AS j`)) as {
        site_id: string; site_code: string;
        levelling_enabled: boolean; max_moves: number; horizon_weeks: number; weeks: string[];
        skills: { skill: string; capacity_days: number }[]; nodes: LevelWbsNode[];
      };
    if (!preview.levelling_enabled) return preview;
    const moves = levelWbsSchedule(preview, preview.max_moves ?? 20);
    return { ...preview, moves, levelled: true };
  }

  /**
   * PLC-031: preview the context a task inherits from its origin
   * (stage/package/template/milestone/gate condition). The site tree
   * read runs first, so the pmo_wbs switch and the caller's regions
   * decide before any preview; nothing is written.
   */
  async plcTaskContextPreview(auth: AuthContext, site: string, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(plcTaskContextSchema, body ?? {});
    await this.tree(site);
    try {
      const ctx = resolvePlcTaskContext({
        projectId: b.project_id,
        copyStageCodes: b.copy_stage_codes,
        origin: {
          kind: b.origin.kind, originId: b.origin.origin_id,
          projectId: b.origin.project_id, stageCode: b.origin.stage_code,
          wbsPackageId: b.origin.wbs_package_id ?? null,
          wbsPackageProjectId: b.origin.wbs_package_project_id ?? null,
        },
        explicitStageCode: b.explicit_stage_code ?? null,
        explicitWbsPackageId: b.explicit_wbs_package_id ?? null,
      });
      // PLC <-> WBS binding: one stage of the project copy and one WBS package of the
      // same project; a package planned under another stage stops the save.
      const assignment = ctx.wbsPackageId
        ? validatePlcWbsAssignment({
            projectId: b.project_id,
            copyStageCodes: b.copy_stage_codes,
            lifecycleVersion: 1,
            assignment: {
              projectId: b.project_id, stageCode: ctx.stageCode,
              wbsPackageId: ctx.wbsPackageId, kind: 'task',
            },
            wbsPackage: {
              id: ctx.wbsPackageId,
              projectId: b.origin.wbs_package_project_id ?? b.project_id,
              code: b.origin.origin_id, stageCode: b.origin.stage_code,
            },
          })
        : null;
      if (assignment) assertSinglePlcBinding([], assignment);
      return { context: ctx, assignment, writes: false };
    } catch (e) {
      throw problems.validation([{ path: '/origin', code: 'plc_task_context', message: (e as Error).message }]);
    }
  }

  /**
   * PLC-034/035/036: preview a Sequence (FS/SS/FF/SF + lag/lead,
   * work calendar + timezone, date constraints, stage attribution
   * across stages), refusing cycles and reporting isolated,
   * unreachable and ownerless nodes before approval/publishing, with
   * the critical path and float. Preview only: the plan is written
   * through the existing dependency save, never here.
   */
  async plcSequencePreview(auth: AuthContext, site: string, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(plcSequencePreviewSchema, body ?? {});
    await this.tree(site);
    const nodes = b.nodes.map((n) => ({
      id: n.id, stageCode: n.stage_code, durationDays: n.duration_days, ownerId: n.owner_id,
    }));
    const links = b.links.map((l) => ({
      fromId: l.from_id, toId: l.to_id, type: l.type, lagDays: l.lag_days,
    }));
    const calendar = {
      timezone: b.calendar.timezone, workingWeekdays: b.calendar.working_weekdays,
      holidays: b.calendar.holidays,
    };
    const constraints = (b.date_constraints ?? []).map((c) => ({
      nodeId: c.node_id, kind: c.kind, date: c.date,
    }));
    try {
      for (const link of links) assertPlcSequenceLink(link, nodes, calendar, constraints);
      const report = validatePlcSequenceGraph(nodes, links);
      assertPlcSequencePublishable(nodes, links);
      // INIT-03/INIT-AI: assess the optional AI draft with the
      // authenticated user as actor. Preview only — assignments are
      // caller preview context, official entry re-resolves stored
      // assignments and goes through the existing saves after human
      // Review/Approve; AI never approves, sends or activates.
      const aiDraft = b.ai_draft
        ? assessInit03AiDraft(init03AiDraftSettingsFromStored({ enabled: true }), {
            projectId: b.ai_draft.project_id,
            actor: {
              id: auth.user.id, kind: 'human', isAdmin: auth.state.isAdmin,
              assignments: b.ai_draft.assignments.map((a) => ({
                userId: a.user_id, role: a.role as Init03Role,
                projectId: a.project_id, stageCode: a.stage_code ?? null,
                workPackageId: a.work_package_id ?? null,
                isPrimary: a.is_primary, deputyUserId: a.deputy_user_id ?? null,
                actions: a.actions as Init03Action[] | undefined,
              })),
            },
            existingIds: b.ai_draft.existing_ids,
            scheduleShiftDays: b.ai_draft.schedule_shift_days,
            items: b.ai_draft.items.map((i) => ({
              id: i.id, kind: i.kind,
              placement: {
                projectId: i.placement.project_id,
                stageCode: i.placement.stage_code,
                wbsPackageId: i.placement.wbs_package_id ?? null,
                parentId: i.placement.parent_id ?? null,
              },
              values: i.values, attributes: i.attributes,
              relations: i.relations?.map((r) => ({ type: r.type, targetId: r.target_id })),
              ownerId: i.owner_id, assigneeIds: i.assignee_ids,
              plannedStart: i.planned_start ?? null,
              plannedFinish: i.planned_finish ?? null,
              dependencies: i.dependencies?.map((d) => ({
                fromId: d.from_id, type: d.type, lagDays: d.lag_days,
              })),
              verificationCriteria: i.verification_criteria,
              verifierId: i.verifier_id ?? null,
              workflowFrom: i.workflow_from ?? null,
              workflowTo: i.workflow_to ?? null,
              workflowRoles: i.workflow_roles as Init03Role[] | undefined,
              touchesFrozenBaseline: i.touches_frozen_baseline,
              changeRequestId: i.change_request_id ?? null,
              sources: i.sources.map((s) => ({
                ref: s.ref, title: s.title, retrievedAt: s.retrieved_at,
              })),
              confidence: i.confidence, current: i.current ?? null,
            })),
          })
        : null;
      return {
        publishable: true, report, critical_path: plcCriticalPath(nodes, links),
        calendar, writes: false, ai_draft: aiDraft,
        wbs_rollup: b.wbs_nodes ? plcWbsRollup(b.wbs_nodes.map((n) => ({
          id: n.id, parentId: n.parent_id, progress: n.progress, cost: n.cost }))) : null,
        task_completion: b.task_completion ? assessPlcTaskCompletion({
          evidenceRequired: b.task_completion.evidence_required,
          evidenceVerified: b.task_completion.evidence_verified,
          reviewRequired: b.task_completion.review_required,
          reviewPassed: b.task_completion.review_passed }) : null,
        governing_date_change: b.governing_date_change
          ? assessPlcGoverningDateChange({
              affectedSuccessors: b.governing_date_change.affected_successors,
              affectedMilestones: b.governing_date_change.affected_milestones,
              affectedGates: b.governing_date_change.affected_gates,
              impactPreviewedBeforeSave:
                b.governing_date_change.impact_previewed_before_save,
              exceedsTolerance: b.governing_date_change.exceeds_tolerance,
              materialImpact: b.governing_date_change.material_impact,
              approved: b.governing_date_change.approved }) : null,
        mirror_preview: b.mirror_preview ? (() => { const mp = b.mirror_preview; return {
          decideInit03AiDraft: 'decideInit03AiDraft' in mp ? mirrorOk(decideInit03AiDraft(...(mp.decideInit03AiDraft as Parameters<typeof decideInit03AiDraft>))) : null,
          assertPlcWbsPackage: 'assertPlcWbsPackage' in mp ? mirrorOk(assertPlcWbsPackage(...(mp.assertPlcWbsPackage as Parameters<typeof assertPlcWbsPackage>))) : null,
          assertPlcWbsBaselineChange: 'assertPlcWbsBaselineChange' in mp ? mirrorOk(assertPlcWbsBaselineChange(...(mp.assertPlcWbsBaselineChange as Parameters<typeof assertPlcWbsBaselineChange>))) : null,
          assertPlcTask: 'assertPlcTask' in mp ? mirrorOk(assertPlcTask(...(mp.assertPlcTask as Parameters<typeof assertPlcTask>))) : null,
          reopenPlcTask: 'reopenPlcTask' in mp ? mirrorOk(reopenPlcTask(...(mp.reopenPlcTask as Parameters<typeof reopenPlcTask>))) : null,
          assertPlcWorkflowTransition: 'assertPlcWorkflowTransition' in mp ? mirrorOk(assertPlcWorkflowTransition(...(mp.assertPlcWorkflowTransition as Parameters<typeof assertPlcWorkflowTransition>))) : null,
          assertPlcWorkflowVersionUse: 'assertPlcWorkflowVersionUse' in mp ? mirrorOk(assertPlcWorkflowVersionUse(...(mp.assertPlcWorkflowVersionUse as Parameters<typeof assertPlcWorkflowVersionUse>))) : null,
          assertPlcWorkflowTransitionAllowed: 'assertPlcWorkflowTransitionAllowed' in mp ? mirrorOk(assertPlcWorkflowTransitionAllowed(...(mp.assertPlcWorkflowTransitionAllowed as Parameters<typeof assertPlcWorkflowTransitionAllowed>))) : null,
          assertPlcWorkflowPublishable: 'assertPlcWorkflowPublishable' in mp ? mirrorOk(assertPlcWorkflowPublishable(...(mp.assertPlcWorkflowPublishable as Parameters<typeof assertPlcWorkflowPublishable>))) : null,
          assertPlcWorkflowAutomation: 'assertPlcWorkflowAutomation' in mp ? mirrorOk(assertPlcWorkflowAutomation(...(mp.assertPlcWorkflowAutomation as Parameters<typeof assertPlcWorkflowAutomation>))) : null,
        }; })() : null,
      };
    } catch (e) {
      throw problems.validation([{ path: '/links', code: 'plc_sequence', message: (e as Error).message }]);
    }
  }

  /**
   * Launch waves, material readiness and scenario compare/promote (10946):
   * compute only, mirroring the DB doors. The site tree read runs first, so
   * the pmo_wbs switch and the caller's regions decide; nothing is written
   * and promotion itself stays with the existing approved-plan save.
   */
  async launchScenarioPreview(auth: AuthContext, site: string, body: unknown): Promise<unknown> {
    await this.limit(auth);
    const b = parse(launchScenarioPreviewSchema, body ?? {});
    await this.tree(site);
    const metrics: ScenarioMetrics[] = b.scenarios.map((s) => ({
      code: s.code, cost: s.cost ?? null, finishDate: s.finish_date ?? null,
      siteCount: s.site_count ?? null, riskScore: s.risk_score ?? null,
      benefitScore: s.benefit_score ?? null,
    }));
    const baseline = metrics.find((m) => m.code === b.baseline_code) ?? metrics[0]!;
    const pct = readinessPct(b.material_lines ?? []);
    return {
      labels: LAUNCH_SCENARIO_LABELS,
      readiness: { pct, band: readinessBand(pct) },
      baseline: baseline.code,
      deltas: metrics.map((m) => scenarioDeltas(baseline, m)),
      scores: scenarioScores(metrics),
      promote: b.scenarios.map((s) => ({
        code: s.code, can_promote: canPromote(s.status ?? 'draft', b.can_approve === true),
      })),
      writes: false,
    };
  }

  // --- WBS structures (9921): dictionary, coding, OBS/CBS/RBS/RACI, control accounts ---
  async structuresSettings(): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT pmo_wbs_structures_settings_state() AS j`);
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
    return this.callJ(Prisma.sql`SELECT admin_set_pmo_wbs_structures_settings(${JSON.stringify(merged)}::jsonb, ${b.reason}::text, ${b.version ?? null}::integer) AS j`);
  }
  async structures(site: string): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT pmo_structure_nodes_json(${site}::uuid) AS j`);
  }
  async saveStructureNode(site: string, body: unknown): Promise<unknown> {
    const b = parse(z.object({ node: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict(), body ?? {});
    return this.callJ(Prisma.sql`SELECT pmo_structure_node_save(${site}::uuid, ${JSON.stringify(b.node)}::jsonb, ${b.reason}::text) AS j`);
  }
  async dictionary(site: string): Promise<unknown> {
    return this.callJ(Prisma.sql`SELECT pmo_wbs_dictionary_json(${site}::uuid) AS j`);
  }
  async saveNodeStructure(site: string, id: string, body: unknown): Promise<unknown> {
    const b = parse(z.object({ structure: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict(), body ?? {});
    const raci = Array.isArray(b.structure.raci) ? b.structure.raci as RaciEntry[] : [];
    const raciProblems = raci.length ? raciErrors(raci) : [];
    // A duplicate user+role can never be stored (unique index); refuse it
    // here with the named problem. Accountable/Responsible completeness
    // stays governed by require_raci_accountable in the door and is
    // reported back on every save.
    if (raciProblems.includes('duplicate_entry')) {
      throw problems.validation([{ path: '/structure/raci', code: 'duplicate_entry',
        message: 'The same user holds the same RACI role twice on this node.' }]);
    }
    const saved = await this.callJ(Prisma.sql`SELECT pmo_wbs_node_structure_save(${site}::uuid, ${id}::uuid, ${JSON.stringify(b.structure)}::jsonb, ${b.reason}::text) AS j`) as Record<string, unknown>;
    return { ...saved, raci_problems: raciProblems };
  }
  async saveControlAccount(site: string, body: unknown): Promise<unknown> {
    const b = parse(z.object({ account: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000) }).strict(), body ?? {});
    return this.callJ(Prisma.sql`SELECT pmo_control_account_save(${site}::uuid, ${JSON.stringify(b.account)}::jsonb, ${b.reason}::text) AS j`);
  }
  async codingNext(site: string, parent: string | undefined): Promise<unknown> {
    const door = await this.callJ(Prisma.sql`SELECT pmo_wbs_coding_next(${site}::uuid, ${parent ?? null}::uuid) AS j`) as Record<string, unknown>;
    const tree = await this.tree(site) as { nodes?: Record<string, unknown>[] };
    const nodes = tree.nodes ?? [];
    const parentNode = parent ? nodes.find((n) => n.id === parent) : undefined;
    const childCount = nodes.filter((n) => (n.parent_id ?? null) === (parent ?? null)).length;
    const coding = await this.codingSettings();
    return { ...door,
      next_code_preview: nextWbsCode(
        typeof parentNode?.code === 'string' ? parentNode.code : null, childCount, coding),
      parent_code: typeof parentNode?.code === 'string' ? parentNode.code : null,
      child_count: childCount };
  }

}

