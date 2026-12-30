import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';

/**
 * Governance tailoring unification (migrations 97032 + 99999990, locked
 * specification): one hierarchical policy
 * (org | portfolio | program | project, Project > Program > Portfolio >
 * Org) over governance_scope_policies. Project Board stays
 * steering_committees scope_kind='project' (99950); CCB stays
 * pmo_change_control_boards / pmo_change_decisions (9692); routing calls
 * the live cc_authority_eval (999695). Writes need settings edit, a
 * reason, step-up and a matching If-Match version; the SQL doors repeat
 * every check for direct callers.
 */
const tierRule = z.object({
  tier: z.string().trim().min(1).max(60),
  min_budget: z.number().nonnegative().nullable().optional(),
  max_budget: z.number().nonnegative().nullable().optional(),
  risk_level: z.string().trim().max(60).nullable().optional(),
  requires_project_board: z.boolean(),
  ccb_mode_override: z.enum(['separate', 'project_board', 'authority_matrix_only']).nullable().optional(),
  sla_hours: z.number().int().min(1).max(8760),
  quorum_min: z.number().int().min(1).max(100),
}).strict();
const policyBody = z.object({
  project_board_mode: z.enum(['off', 'optional', 'required_by_tier']).nullable().optional(),
  ccb_mode: z.enum(['separate', 'project_board', 'authority_matrix_only']).nullable().optional(),
  fallback_authority: z.enum(['steering_committee', 'pmo', 'sponsor']).nullable().optional(),
  tier_rules: z.array(tierRule).max(50).nullable().optional(),
  escalation_policy: z.object({
    policy: z.enum(['parent_steering', 'pmo_then_parent', 'manual']),
    sla_hours: z.number().int().min(1).max(8760),
    reminder_hours: z.number().int().min(0).max(8760),
    absence_delegation: z.boolean(),
  }).strict().nullable().optional(),
  auto_provision_board_on_tier: z.boolean().nullable().optional(),
  hide_disabled_modules_in_ui: z.boolean().nullable().optional(),
  allow_minor_changes_without_board: z.boolean().nullable().optional(),
  minor_change_max_amount: z.number().nonnegative().nullable().optional(),
  minor_change_max_days: z.number().int().nonnegative().nullable().optional(),
  prevent_silent_approval: z.boolean().nullable().optional(),
  audit_reason_required: z.boolean().nullable().optional(),
  default_methodology: z.enum(['waterfall', 'scrum', 'kanban', 'hybrid']).nullable().optional(),
  methodology_config: z.record(z.string(), z.unknown()).nullable().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const simulateBody = z.object({
  project_id: z.string().uuid().optional(),
  budget: z.number().nonnegative().optional(),
  risk_level: z.string().trim().max(60).optional(),
}).strict();
const evaluateBody = z.object({
  change_id: z.string().uuid(),
}).strict();
const SCOPES = ['org', 'portfolio', 'program', 'project'] as const;
type Scope = (typeof SCOPES)[number];

export interface GovernancePolicy {
  scope_type: Scope; scope_id: string | null; inherited: boolean; version: number;
  [key: string]: unknown;
}

@Injectable()
export class GovernanceService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private scope(scopeType: string, scopeId?: string): { type: Scope; id: string | null } {
    if (!(SCOPES as readonly string[]).includes(scopeType)) {
      throw problems.validation([{ path: '/scopeType', code: 'unknown_scope', message: `Unknown governance scope: ${scopeType}.` }]);
    }
    const type = scopeType as Scope;
    if (type === 'org') return { type, id: null };
    if (!scopeId || !z.string().uuid().safeParse(scopeId).success) {
      throw problems.validation([{ path: '/scopeId', code: 'invalid', message: 'scopeId is a uuid.' }]);
    }
    return { type, id: scopeId };
  }

  async getPolicy(scopeType: string, scopeId?: string): Promise<GovernancePolicy> {
    await this.access.requireAdmin('settings', 'view');
    const s = this.scope(scopeType, scopeId);
    return this.door.rawDoorR<GovernancePolicy>(
      Prisma.sql`SELECT governance_policy_get(${s.type}::text, ${s.id}::uuid) AS r`);
  }

  async savePolicy(auth: AuthContext, scopeType: string, scopeId: string | undefined, ifMatch: string | undefined, raw: unknown): Promise<GovernancePolicy> {
    const etag = parseIfMatch(ifMatch);
    const { reason, ...policy } = parse(policyBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const s = this.scope(scopeType, scopeId);
    await this.stepUp.require(auth);
    if (etag !== null) {
      const cur = await this.door.rawDoorR<GovernancePolicy>(
        Prisma.sql`SELECT governance_policy_get(${s.type}::text, ${s.id}::uuid) AS r`);
      if (cur.version !== etag) {
        throw new ProblemException(412, 'precondition_failed', { detail: 'The governance policy changed since you read it. Reload and try again.' });
      }
    }
    return this.door.rawDoorR<GovernancePolicy>(
      Prisma.sql`SELECT governance_policy_save(${s.type}::text, ${s.id}::uuid, ${JSON.stringify(policy)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  async resetPolicy(auth: AuthContext, scopeType: string, scopeId: string, raw: unknown): Promise<GovernancePolicy> {
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    await this.access.requireAdmin('settings', 'edit');
    const s = this.scope(scopeType, scopeId);
    await this.stepUp.require(auth);
    return this.door.rawDoorR<GovernancePolicy>(
      Prisma.sql`SELECT governance_policy_reset(${s.type}::text, ${s.id}::uuid, ${reason}::text) AS r`);
  }

  async effective(projectId: string) {
    await this.access.requireRegions('pmo', 'view');
    if (!z.string().uuid().safeParse(projectId).success) {
      throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    }
    return this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT governance_effective_config(${projectId}::uuid) AS r`);
  }

  /** Dry-run before saving: who decides, and why, for this budget/risk. */
  async simulate(raw: unknown) {
    await this.access.requireAdmin('settings', 'view');
    const body = parse(simulateBody, raw);
    const cfg = body.project_id
      ? await this.door.rawDoorR<Record<string, unknown>>(
          Prisma.sql`SELECT governance_effective_config(${body.project_id}::uuid) AS r`)
      : await this.door.rawDoorR<Record<string, unknown>>(
          Prisma.sql`SELECT governance_policy_get('org'::text, NULL::uuid) AS r`);
    const rules = (cfg.tier_rules as { tier: string; min_budget?: number | null; max_budget?: number | null; risk_level?: string | null; requires_project_board: boolean; ccb_mode_override?: string | null }[] | undefined) ?? [];
    const budget = body.budget ?? (typeof cfg.budget_amount === 'number' ? cfg.budget_amount : undefined);
    const tier = rules
      .filter((r) => (r.min_budget == null || budget === undefined || budget >= r.min_budget)
        && (r.max_budget == null || budget === undefined || budget <= r.max_budget)
        && (r.risk_level == null || body.risk_level === undefined || r.risk_level === body.risk_level))
      .sort((a, b) => (b.min_budget ?? 0) - (a.min_budget ?? 0))[0] ?? null;
    const ccbMode = tier?.ccb_mode_override ?? (cfg.ccb_mode as string | undefined) ?? 'separate';
    const owner = cfg.project_board_mode === 'off'
      ? (cfg.fallback_authority as string | undefined) ?? 'steering_committee'
      : ccbMode === 'project_board' ? 'project_board'
      : ccbMode === 'authority_matrix_only' ? 'authority_matrix' : 'ccb';
    return {
      tier, decision_owner: owner, ccb_mode: ccbMode,
      project_board_mode: cfg.project_board_mode ?? null,
      fallback_authority: cfg.fallback_authority ?? null,
      escalation_policy: cfg.escalation_policy ?? null,
      reason: `tier=${tier?.tier ?? 'none'} project_board_mode=${String(cfg.project_board_mode ?? 'unset')} ccb_mode=${ccbMode}`,
    };
  }

  /** Wraps the live routing door, which calls cc_authority_eval itself. */
  async evaluateAuthority(raw: unknown) {
    await this.access.requireRegions('pmo', 'view');
    const body = parse(evaluateBody, raw);
    return this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT resolve_change_authority(${body.change_id}::uuid) AS r`);
  }

  async decisions(q: Query) {
    await this.access.requireRegions('pmo', 'view');
    const origin = oneParam(q, 'origin_kind');
    const project = oneParam(q, 'project_id');
    const limitRaw = oneParam(q, 'limit');
    const limit = limitRaw === undefined ? 100 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 500.' }]);
    }
    if (project !== undefined && !z.string().uuid().safeParse(project).success) {
      throw problems.validation([{ path: '/project_id', code: 'invalid', message: 'project_id is a uuid.' }]);
    }
    return this.door.rawDoorR<unknown>(
      Prisma.sql`SELECT governance_decisions_unified(${origin ?? null}::text, ${project ?? null}::uuid, ${limit}::int) AS r`);
  }
}
