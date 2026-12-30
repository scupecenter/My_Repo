import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';

/**
 * Multi-methodology delivery (97033 + 202612302100): Waterfall keeps
 * MS1-MS10/G2-G10 untouched; Scrum/Kanban run in clean agile_* tables;
 * Hybrid keeps stage gates (Fix) over flexible scope (Flex). Defaults
 * resolve Project > Program > Portfolio > Org through
 * governance_scope_policies; settings_scoped is never modified. Writes
 * need project edit visibility, a reason, step-up and If-Match; the SQL
 * doors repeat every check for direct callers.
 */
const methodology = z.enum(['waterfall', 'scrum', 'kanban', 'hybrid']);
const reason = z.string().trim().min(3).max(1000);
const configBody = z.object({
  default_methodology: methodology,
  hide_irrelevant_tabs: z.boolean(),
  allow_switch_after_start: z.boolean(),
  scrum: z.object({
    sprint_length_days: z.number().int().min(1).max(60),
    require_product_owner: z.boolean(),
    require_scrum_master: z.boolean(),
    estimation_unit: z.enum(['story_points', 'hours']),
    require_sprint_goal: z.boolean().optional(),
    capacity_mode: z.enum(['warn', 'block']).optional(),
    velocity_window: z.number().int().min(1).max(24).optional(),
    dor: z.object({
      mode: z.enum(['off', 'warn', 'block']),
      require_estimate: z.boolean(),
      require_assignee: z.boolean(),
      require_acceptance_criteria: z.boolean(),
      checklist: z.array(z.string().trim().min(1).max(80)).max(30),
    }).strict().optional(),
    dod: z.object({
      mode: z.enum(['off', 'warn', 'block']),
      require_acceptance_criteria: z.boolean(),
      require_no_open_children: z.boolean(),
      checklist: z.array(z.string().trim().min(1).max(80)).max(30),
    }).strict().optional(),
  }).strict(),
  kanban: z.object({
    wip_limits: z.object({
      backlog: z.number().int().min(0).max(10000),
      ready: z.number().int().min(0).max(10000),
      in_progress: z.number().int().min(0).max(10000),
      review: z.number().int().min(0).max(10000),
    }).strict(),
    wip_mode: z.enum(['warn', 'block']),
    swimlanes: z.array(z.string().trim().min(1).max(80)).max(20),
    service_classes: z.array(z.enum(['expedite', 'standard', 'fixed_date', 'intangible'])).max(4),
    sla_hours: z.object({
      expedite: z.number().int().min(1).max(8760),
      standard: z.number().int().min(1).max(8760),
      fixed_date: z.number().int().min(1).max(8760),
      intangible: z.number().int().min(1).max(8760),
    }).strict(),
    expedite_wip_bypass: z.boolean().optional(),
    aging_wip_warn_hours: z.number().int().min(1).max(8760).optional(),
    throughput_window_days: z.number().int().min(1).max(365).optional(),
  }).strict(),
  hybrid: z.object({
    stage_gates_enabled: z.boolean(),
    fix_flex_tolerance_percent: z.number().min(0).max(100),
    escalation_authority: z.enum(['steering_committee', 'pmo', 'sponsor']),
    agile_track_weight_percent: z.number().min(0).max(100).optional(),
    auto_rollup: z.boolean().optional(),
  }).strict(),
  workflow_scheme: z.enum(['waterfall_ms', 'scrum', 'kanban', 'hybrid_stage_gate']),
  required_roles: z.array(z.enum(['product_owner', 'scrum_master', 'delivery_lead',
    'delivery_member', 'release_manager', 'agile_coach', 'rte',
    'kanban_flow_manager', 'stakeholder'])).max(9),
  ai: z.object({
    suggestions_enabled: z.boolean(),
    provider: z.literal('local'),
    human_in_the_loop: z.literal(true),
  }).strict(),
  reason,
}).strict();
const projectBody = z.object({
  delivery_methodology: methodology.optional(),
  agile_board_config: z.record(z.string(), z.unknown()).optional(),
  handover_mode: z.enum(['standard', 'agile_release', 'hybrid_stage_gate']).optional(),
  reason,
}).strict();
const workItemBody = z.object({
  sprint_id: z.string().uuid().nullable().optional(),
  release_id: z.string().uuid().nullable().optional(),
  parent_id: z.string().uuid().nullable().optional(),
  task_instance_id: z.string().uuid().nullable().optional(),
  wbs_node_id: z.string().uuid().nullable().optional(),
  kind: z.enum(['epic', 'feature', 'story', 'task', 'bug', 'spike']).optional(),
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().max(10000).nullable().optional(),
  status: z.enum(['backlog', 'ready', 'in_progress', 'review', 'done', 'blocked', 'cancelled']).optional(),
  priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
  story_points: z.number().nonnegative().nullable().optional(),
  estimate_hours: z.number().nonnegative().nullable().optional(),
  assignee_id: z.string().uuid().nullable().optional(),
  reporter_id: z.string().uuid().nullable().optional(),
  board_column: z.enum(['backlog', 'ready', 'in_progress', 'review', 'done']).optional(),
  swimlane: z.string().trim().max(80).nullable().optional(),
  service_class: z.enum(['expedite', 'standard', 'fixed_date', 'intangible']).optional(),
  wip_override_reason: z.string().trim().max(1000).nullable().optional(),
  rank: z.number().optional(),
  due_at: z.string().datetime().nullable().optional(),
  acceptance_criteria: z.string().max(10000).nullable().optional(),
  dor_checked: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  dod_checked: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  delivery_track: z.enum(['stage_gate', 'agile']).optional(),
  rollup_weight: z.number().min(0).max(1000).optional(),
  reason,
}).strict();
const sprintBody = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  goal: z.string().max(2000).nullable().optional(),
  status: z.enum(['planned', 'active', 'closed', 'cancelled']).optional(),
  starts_on: z.string().date().nullable().optional(),
  ends_on: z.string().date().nullable().optional(),
  capacity_points: z.number().nonnegative().optional(),
  retro: z.record(z.string(), z.unknown()).optional(),
  next_sprint_id: z.string().uuid().nullable().optional(),
  reason,
}).strict();
const releaseBody = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  version_label: z.string().trim().max(80).nullable().optional(),
  status: z.enum(['planned', 'ready', 'released', 'handed_over', 'cancelled']).optional(),
  target_date: z.string().date().nullable().optional(),
  handover_mode: z.enum(['standard', 'agile_release', 'hybrid_stage_gate']).optional(),
  handover_record_ref: z.string().trim().max(300).nullable().optional(),
  site_id: z.string().uuid().nullable().optional(),
  om_workflow_ref: z.string().trim().max(300).nullable().optional(),
  governance_decision_ref: z.string().trim().max(300).nullable().optional(),
  scope_change_percent: z.number().nonnegative().optional(),
  reason,
}).strict();
const roleBody = z.object({
  user_id: z.string().uuid().optional(),
  role: z.enum(['product_owner', 'scrum_master', 'delivery_lead', 'delivery_member',
    'release_manager', 'agile_coach', 'rte', 'kanban_flow_manager', 'stakeholder']).optional(),
  is_primary: z.boolean().optional(),
  reason,
}).strict();

export interface Versioned { version: number; [key: string]: unknown }

@Injectable()
export class MethodologyService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private uuid(value: string, path: string): string {
    if (!z.string().uuid().safeParse(value).success) {
      throw problems.validation([{ path, code: 'invalid', message: `${path} is a uuid.` }]);
    }
    return value;
  }

  async settings(): Promise<Versioned> {
    await this.access.requireAdmin('settings', 'view');
    return this.door.rawDoorR<Versioned>(Prisma.sql`SELECT methodology_settings_get() AS r`);
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why, ...body } = parse(configBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    return this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT methodology_settings_save(${JSON.stringify(body)}::jsonb, ${why}::text, ${etag}::int) AS r`);
  }

  async effective(projectId: string) {
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'dashboard', 'view');
    return this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT methodology_effective_config(${projectId}::uuid) AS r`);
  }

  async saveProject(auth: AuthContext, projectId: string, ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why, ...patch } = parse(projectBody, raw);
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'dashboard', 'edit');
    await this.stepUp.require(auth);
    return this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT methodology_project_save(${projectId}::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text, ${etag}::int) AS r`);
  }

  async board(projectId: string) {
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'dashboard', 'view');
    return this.door.rawDoorR<unknown>(Prisma.sql`SELECT agile_board(${projectId}::uuid) AS r`);
  }

  private async write<T>(auth: AuthContext, projectId: string, run: () => Promise<T>): Promise<T> {
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'dashboard', 'edit');
    await this.stepUp.require(auth);
    return run();
  }

  async createWorkItem(auth: AuthContext, projectId: string, raw: unknown): Promise<Versioned> {
    const { reason: why, ...patch } = parse(workItemBody.required({ title: true }), raw);
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT agile_work_item_save(${projectId}::uuid, NULL::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text, NULL::int) AS r`));
  }

  async saveWorkItem(auth: AuthContext, projectId: string, itemId: string, ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why, ...patch } = parse(workItemBody, raw);
    this.uuid(itemId, '/itemId');
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT agile_work_item_save(${projectId}::uuid, ${itemId}::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text, ${etag}::int) AS r`));
  }

  async createSprint(auth: AuthContext, projectId: string, raw: unknown): Promise<Versioned> {
    const { reason: why, ...patch } = parse(sprintBody.required({ name: true }), raw);
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT agile_sprint_save(${projectId}::uuid, NULL::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text, NULL::int) AS r`));
  }

  async saveSprint(auth: AuthContext, projectId: string, sprintId: string, ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why, ...patch } = parse(sprintBody, raw);
    this.uuid(sprintId, '/sprintId');
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT agile_sprint_save(${projectId}::uuid, ${sprintId}::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text, ${etag}::int) AS r`));
  }

  async createRelease(auth: AuthContext, projectId: string, raw: unknown): Promise<Versioned> {
    const { reason: why, ...patch } = parse(releaseBody.required({ name: true }), raw);
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT agile_release_save(${projectId}::uuid, NULL::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text, NULL::int) AS r`));
  }

  async saveRelease(auth: AuthContext, projectId: string, releaseId: string, ifMatch: string | undefined, raw: unknown): Promise<Versioned> {
    const etag = parseIfMatch(ifMatch);
    const { reason: why, ...patch } = parse(releaseBody, raw);
    this.uuid(releaseId, '/releaseId');
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT agile_release_save(${projectId}::uuid, ${releaseId}::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text, ${etag}::int) AS r`));
  }

  async createRole(auth: AuthContext, projectId: string, raw: unknown): Promise<Versioned> {
    const { reason: why, ...patch } = parse(roleBody.required({ user_id: true, role: true }), raw);
    return this.write(auth, projectId, () => this.door.rawDoorR<Versioned>(
      Prisma.sql`SELECT project_methodology_role_save(${projectId}::uuid, NULL::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text, NULL::int) AS r`));
  }

  async removeRole(auth: AuthContext, projectId: string, roleId: string, ifMatch: string | undefined, raw: unknown) {
    const etag = parseIfMatch(ifMatch);
    const { reason: why } = parse(z.object({ reason }).strict(), raw);
    this.uuid(roleId, '/roleId');
    return this.write(auth, projectId, () => this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT project_methodology_role_remove(${projectId}::uuid, ${roleId}::uuid, ${why}::text, ${etag}::int) AS r`));
  }

  async portfolioRollup() {
    await this.access.requireRegions('dashboard', 'view');
    return this.door.rawDoorR<unknown>(Prisma.sql`SELECT methodology_portfolio_rollup() AS r`);
  }

  async aiSuggestions(projectId: string, raw: unknown) {
    const body = parse(z.object({ scope: z.enum(['project', 'sprint', 'board']).optional() }).strict(), raw ?? {});
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'dashboard', 'view');
    return this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT methodology_ai_suggestions(${projectId}::uuid, ${JSON.stringify(body)}::jsonb) AS r`);
  }

  async aiDecision(auth: AuthContext, projectId: string, raw: unknown) {
    const { reason: why, ...patch } = parse(z.object({
      suggestion_key: z.string().trim().min(1).max(300),
      kind: z.string().trim().min(1).max(80),
      decision: z.enum(['accepted', 'rejected']),
      suggestion: z.record(z.string(), z.unknown()).optional(),
      reason,
    }).strict(), raw);
    return this.write(auth, projectId, () => this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT methodology_ai_decision_save(${projectId}::uuid, ${JSON.stringify(patch)}::jsonb, ${why}::text) AS r`));
  }

  async flowMetrics(projectId: string) {
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'dashboard', 'view');
    return this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT agile_flow_metrics(${projectId}::uuid) AS r`);
  }

  async hybridRollup(projectId: string) {
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'dashboard', 'view');
    return this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT methodology_hybrid_rollup(${projectId}::uuid) AS r`);
  }

  async absenceCoverage(projectId: string) {
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, 'dashboard', 'view');
    return this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT methodology_absence_coverage(${projectId}::uuid) AS r`);
  }
}
