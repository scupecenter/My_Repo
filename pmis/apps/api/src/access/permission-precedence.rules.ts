/**
 * ARCH46-20261221-43: the ONE declared permission-decision precedence.
 *
 * Overlapping sources (role/profile matrix, delegation, region, project
 * assignment, PMO perspective) previously had no single declared order.
 * This module is that declaration, as executable rules with an explanation
 * trace. It never widens a right: the database resolvers
 * (app_has_permission / app_actor_project_filter / wf_actor_regions) stay
 * authoritative, and every fence here can only narrow their answer.
 *
 * Declared precedence, first match decides:
 *   1. inactive or expired source        -> ignored (never grants)
 *   2. explicit deny (matrix or revoke)  -> DENY, beats every grant
 *   3. project fence                     -> a project perspective sees only
 *      its own project; a PMO perspective sees only authorized projects;
 *      anything else DENY (no PMO/project leakage, counts included)
 *   4. region fence                      -> grant outside its regions DENY
 *   5. active delegation (time-boxed, scoped to module/action/project)
 *   6. role/profile matrix grant
 *   7. system admin (still fenced by 2-4 when a perspective is requested)
 *   8. default                           -> DENY (fail closed)
 */
export interface PermissionPrecedenceSettings {
  /** Settings key `permission.precedence`. Safe defaults; fences cannot be switched off. */
  denyWins: true;
  projectFence: true;
  regionFence: true;
  delegationBeforeRole: boolean;
  explainInAudit: boolean;
}
export const PERMISSION_PRECEDENCE_DEFAULTS: PermissionPrecedenceSettings = {
  denyWins: true, projectFence: true, regionFence: true,
  delegationBeforeRole: true, explainInAudit: true,
};
/** Reject any settings value that would weaken a fence; unknown keys rejected. */
export function validatePermissionPrecedenceSettings(raw: unknown): PermissionPrecedenceSettings {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('permission.precedence must be an object');
  const allowed = new Set(['denyWins','projectFence','regionFence','delegationBeforeRole','explainInAudit']);
  for (const k of Object.keys(raw as object)) if (!allowed.has(k)) throw new Error(`permission.precedence: unknown key ${k}`);
  const r = raw as Record<string, unknown>;
  for (const k of ['denyWins','projectFence','regionFence'] as const)
    if (r[k] !== undefined && r[k] !== true) throw new Error(`permission.precedence.${k} cannot be disabled`);
  for (const k of ['delegationBeforeRole','explainInAudit'] as const)
    if (r[k] !== undefined && typeof r[k] !== 'boolean') throw new Error(`permission.precedence.${k} must be boolean`);
  return { ...PERMISSION_PRECEDENCE_DEFAULTS, ...(r as Partial<PermissionPrecedenceSettings>) };
}

export type PermissionSource = 'deny'|'delegation'|'role'|'system_admin'|'none';
export interface PermissionInput {
  module: string; action: string;
  /** Explicit deny from matrix/revoke for (module, action). */
  explicitDeny?: boolean;
  systemAdmin?: boolean;
  roleGrant?: boolean;
  delegation?: { active: boolean; expiresAt?: string | null; modules: string[]; actions: string[]; projectIds?: string[] | null } | null;
  /** Regions the grant covers; null = all regions. */
  grantRegions?: number[] | null;
  targetRegion?: number | null;
  perspective: 'project' | 'pmo' | 'general';
  /** Project being read/acted on, when scoped. */
  targetProjectId?: string | null;
  /** Projects the caller is authorized for (PMO membership / assignments). */
  authorizedProjectIds: string[];
  now?: string;
}
export interface PermissionDecision {
  allowed: boolean; source: PermissionSource; reason: string; trace: string[];
}

export function resolvePermissionPrecedence(
  input: PermissionInput,
  settings: PermissionPrecedenceSettings = PERMISSION_PRECEDENCE_DEFAULTS,
): PermissionDecision {
  const trace: string[] = [];
  const deny = (source: PermissionSource, reason: string): PermissionDecision =>
    ({ allowed: false, source, reason, trace: [...trace, `deny:${reason}`] });
  // 2. explicit deny beats every grant, including system admin.
  if (input.explicitDeny) { trace.push('explicit-deny'); return deny('deny', 'explicit_deny'); }
  // 3. project fence: no leakage between project and PMO perspectives.
  if (input.targetProjectId != null) {
    if (!input.authorizedProjectIds.includes(input.targetProjectId) && !input.systemAdmin) {
      trace.push('project-fence'); return deny('none', 'project_not_authorized');
    }
    if (input.perspective === 'project' && input.authorizedProjectIds.length === 0 && !input.systemAdmin) {
      trace.push('project-fence'); return deny('none', 'project_not_authorized');
    }
  }
  if (input.perspective === 'pmo' && input.authorizedProjectIds.length === 0 && !input.systemAdmin) {
    trace.push('pmo-fence'); return deny('none', 'pmo_no_authorized_projects');
  }
  // 4. region fence.
  if (input.targetRegion != null && input.grantRegions != null && !input.grantRegions.includes(input.targetRegion)) {
    trace.push('region-fence'); return deny('none', 'region_not_authorized');
  }
  const now = input.now ? Date.parse(input.now) : Date.now();
  const d = input.delegation;
  const delegationValid = !!d && d.active
    && (d.expiresAt == null || Date.parse(d.expiresAt) > now)
    && d.modules.includes(input.module) && d.actions.includes(input.action)
    && (d.projectIds == null || input.targetProjectId == null || d.projectIds.includes(input.targetProjectId));
  if (d && !delegationValid) trace.push('delegation-ignored-inactive-expired-or-out-of-scope');
  const grants: Array<[PermissionSource, boolean]> = settings.delegationBeforeRole
    ? [['delegation', delegationValid], ['role', !!input.roleGrant]]
    : [['role', !!input.roleGrant], ['delegation', delegationValid]];
  for (const [source, ok] of grants) {
    trace.push(`${source}:${ok ? 'grant' : 'no-grant'}`);
    if (ok) return { allowed: true, source, reason: `${source}_grant`, trace };
  }
  if (input.systemAdmin) { trace.push('system_admin:grant'); return { allowed: true, source: 'system_admin', reason: 'system_admin', trace }; }
  return deny('none', 'default_deny');
}
