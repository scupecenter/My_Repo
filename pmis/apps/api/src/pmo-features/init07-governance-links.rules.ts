/**
 * INIT-07 governance links for INIT-03 (Master PLC INIT-03/INIT-07/
 * INIT-AI, decision 317; role corrections decisions 318-320) —
 * carrier #3915.
 *
 * #3915 already owns change control (9692), stakeholders (9697) and
 * governance (9922: delegation, tolerances, appraisal, red narrative)
 * plus the PLC change/feasibility assess door. This module adds the
 * missing link contract between an INIT-03 plan change (scope / WBS /
 * Tasks / Milestones / Sequence / Workflow / Baseline) and its
 * stakeholders and governance: who is affected, who must be notified
 * once, who decides inside which tolerance, and when the decision
 * escalates. No second change engine, stakeholder register or
 * governance store is introduced.
 *
 * Role model (318-320): Users Admin, committee and chair,
 * Executive/Sponsor per project (several allowed, one primary, with a
 * deputy), PMO, PM, engineers, quality, finance, acceptance,
 * operations and contractor — full settings, scope and per-action
 * permissions. PRINCE2: one Board Executive owns the Business Case,
 * the Senior User owns benefits and acceptance, the Senior Supplier
 * owns feasibility, resources and quality; the PM works inside Stage
 * Tolerances and the team inside Work Packages. The Sponsor signs the
 * Charter and delegates to the PM; the primary Sponsor is the
 * Executive. PMO controlling sits above the PM in governance and
 * never overrides Sponsor/Board or independent acceptance. AI/Ask is
 * proposal + diff + draft only, with the requesting user's own
 * permissions, membership and scope; AI never approves, sends,
 * publishes or activates.
 *
 * Pure module: it decides and computes, it writes nothing.
 * No completion claim.
 */

function fail(message: string): never {
  throw new Error(`init07 governance links: ${message}`);
}
function req(value: string | null | undefined, label: string): string {
  if (!value || !value.trim()) fail(`${label} is required`);
  return value;
}

export const INIT07_ROLES = [
  'users_admin', 'committee_chair', 'committee_member', 'executive',
  'sponsor', 'senior_user', 'senior_supplier', 'pmo',
  'project_manager', 'engineer', 'quality', 'finance', 'acceptance',
  'operations', 'contractor',
] as const;
export type Init07Role = (typeof INIT07_ROLES)[number];

export interface Init07RoleAssignment {
  userId: string;
  role: Init07Role;
  projectId: string;
  stageCode?: string | null;
  workPackageId?: string | null;
  isPrimary?: boolean;
  deputyUserId?: string | null;
}

export function assertInit07RoleAssignments(
  projectId: string, assignments: Init07RoleAssignment[],
): Init07RoleAssignment[] {
  req(projectId, 'project id');
  for (const a of assignments) {
    req(a.userId, 'assignment user');
    if (!INIT07_ROLES.includes(a.role)) fail(`unknown role ${a.role}`);
    if (a.projectId !== projectId) fail(`role ${a.role} is scoped to this project only`);
    if (a.deputyUserId && a.deputyUserId === a.userId) fail('a deputy is never the holder');
  }
  const primaries = (role: Init07Role) =>
    assignments.filter((a) => a.role === role && a.isPrimary);
  if (primaries('executive').length > 1) fail('one Board Executive per project (PRINCE2)');
  if (primaries('sponsor').length > 1) fail('several Sponsors, one primary');
  if (primaries('committee_chair').length > 1) fail('one committee chair primary');
  if (primaries('project_manager').length > 1) fail('one primary PM per project');
  const executive = primaries('executive')[0];
  const sponsor = primaries('sponsor')[0];
  const pm = primaries('project_manager')[0];
  if (executive && sponsor && executive.userId !== sponsor.userId) {
    fail('the primary Sponsor is the Executive');
  }
  if (executive && pm && executive.userId === pm.userId) {
    fail('the Executive delegates to the PM; they are never the same person');
  }
  if (sponsor && pm && sponsor.userId === pm.userId) {
    fail('the Sponsor signs the Charter and delegates; the PM is another person');
  }
  return assignments;
}

/* --- Settings --- */
export interface Init07LinkSettings {
  enabled: boolean;
  kill_switch: boolean;
  require_stakeholder_links: boolean;
  require_governance_decision: boolean;
  notify_once: boolean;
  pm_tolerance_days: number;
  pm_tolerance_cost_pct: number;
  board_tolerance_days: number;
  dashboard_reflect: boolean;
}
export const INIT07_LINK_DEFAULTS: Init07LinkSettings = {
  enabled: false, kill_switch: false,
  require_stakeholder_links: true, require_governance_decision: true,
  notify_once: true, pm_tolerance_days: 5, pm_tolerance_cost_pct: 5,
  board_tolerance_days: 30, dashboard_reflect: true,
};
export function init07LinkSettingsFromStored(
  stored: Record<string, unknown>,
): Init07LinkSettings {
  const s: Init07LinkSettings = { ...INIT07_LINK_DEFAULTS };
  for (const key of Object.keys(s) as (keyof Init07LinkSettings)[]) {
    const v = stored[key];
    if (typeof v === typeof s[key]) (s as unknown as Record<string, unknown>)[key] = v;
  }
  s.require_stakeholder_links = true;
  s.require_governance_decision = true;
  s.notify_once = true;
  if (!(s.pm_tolerance_days >= 0) || !(s.pm_tolerance_cost_pct >= 0)) {
    fail('PM Stage Tolerances are never negative');
  }
  if (s.board_tolerance_days < s.pm_tolerance_days) {
    fail('Board tolerance never sits below PM Stage Tolerance');
  }
  return s;
}

/* --- The link assessment --- */
export type Init07AffectedKind =
  'scope' | 'wbs' | 'task' | 'milestone' | 'sequence' | 'workflow' | 'baseline';
export interface Init07ChangeLinksInput {
  projectId: string;
  changeRequestId: string;
  requestedBy: string;
  /** AI may draft the link proposal for the user; it never decides. */
  proposedByAi?: boolean;
  affected: { kind: Init07AffectedKind; id: string; ownerId: string }[];
  stakeholderUserIds: string[];
  assignments: Init07RoleAssignment[];
  scheduleShiftDays: number;
  costShiftPct: number;
  touchesFrozenBaseline: boolean;
  affectsAcceptance: boolean;
  affectsQuality: boolean;
  affectsBenefits: boolean;
}

export function assessInit07ChangeLinks(
  settings: Init07LinkSettings, input: Init07ChangeLinksInput,
) {
  if (!settings.enabled || settings.kill_switch) {
    fail('governance links are off by settings or the kill switch; refused closed');
  }
  req(input.projectId, 'project id');
  req(input.changeRequestId, 'change request id');
  req(input.requestedBy, 'change requester');
  assertInit07RoleAssignments(input.projectId, input.assignments);
  if (!input.affected.length) fail('a plan change names its affected INIT-03 items');
  const affectedIds = new Set<string>();
  for (const item of input.affected) {
    req(item.id, 'affected item id');
    req(item.ownerId, `affected ${item.kind} ${item.id} owner`);
    if (affectedIds.has(item.id)) fail(`affected item ${item.id} is linked once`);
    affectedIds.add(item.id);
  }
  const byRole = (role: Init07Role) =>
    input.assignments.filter((a) => a.role === role).map((a) => a.userId);
  const primaryOf = (role: Init07Role) =>
    input.assignments.find((a) => a.role === role && a.isPrimary)?.userId
    ?? byRole(role)[0] ?? null;

  // Stakeholder links: affected owners plus the governance roles the
  // impact touches — Senior User for benefits/acceptance, Senior
  // Supplier for feasibility/resources/quality, finance for cost,
  // quality/acceptance/operations for their domains. One notification
  // per person, however many roles they hold.
  const notify = new Set<string>(input.stakeholderUserIds);
  for (const item of input.affected) notify.add(item.ownerId);
  const addRole = (role: Init07Role) => byRole(role).forEach((u) => notify.add(u));
  addRole('project_manager'); addRole('pmo');
  if (input.affectsBenefits || input.affectsAcceptance) addRole('senior_user');
  if (input.affectsQuality) { addRole('senior_supplier'); addRole('quality'); }
  if (input.affectsAcceptance) { addRole('acceptance'); addRole('operations'); }
  if (Math.abs(input.costShiftPct) > 0) addRole('finance');
  notify.delete(input.requestedBy);
  if (settings.require_stakeholder_links && !notify.size) {
    fail('a plan change links its stakeholders before decision');
  }

  // Decision body by tolerance: PM inside Stage Tolerances, Board
  // (Executive/Sponsor/committee chair) beyond them, committee above
  // Board tolerance. A frozen baseline or acceptance impact always
  // leaves the PM. PMO controlling reviews and escalates above the PM
  // and never decides over Sponsor/Board or independent acceptance.
  const shiftDays = Math.abs(input.scheduleShiftDays);
  const shiftCost = Math.abs(input.costShiftPct);
  const withinPm = shiftDays <= settings.pm_tolerance_days
    && shiftCost <= settings.pm_tolerance_cost_pct
    && !input.touchesFrozenBaseline && !input.affectsAcceptance;
  const withinBoard = shiftDays <= settings.board_tolerance_days;
  const decisionBody = withinPm
    ? 'project_manager'
    : withinBoard ? 'board' : 'committee';
  const deciders = decisionBody === 'project_manager'
    ? [primaryOf('project_manager')].filter(Boolean)
    : decisionBody === 'board'
      ? [primaryOf('executive') ?? primaryOf('sponsor'), primaryOf('committee_chair')]
          .filter(Boolean)
      : [primaryOf('committee_chair'), primaryOf('executive') ?? primaryOf('sponsor')]
          .filter(Boolean);
  if (settings.require_governance_decision && !deciders.length) {
    fail(`no ${decisionBody} decider is assigned for this project`);
  }
  if (deciders.includes(input.requestedBy)) {
    fail('the change requester never decides their own change');
  }
  return {
    status: 'linked' as const,
    writes: false,
    ai_can_approve: false, ai_can_send: false,
    ai_can_activate: false, ai_can_publish: false,
    proposed_by_ai: input.proposedByAi === true,
    project_id: input.projectId,
    change_request_id: input.changeRequestId,
    affected: input.affected,
    stakeholder_links: [...notify].map((userId) => ({
      user_id: userId,
      roles: input.assignments
        .filter((a) => a.userId === userId).map((a) => a.role),
      notify: 'once' as const,
    })),
    governance: {
      decision_body: decisionBody,
      decider_user_ids: deciders,
      within_pm_stage_tolerances: withinPm,
      within_board_tolerance: withinBoard,
      pmo_controlling: {
        reviewer_user_ids: byRole('pmo'),
        above_pm: true,
        overrides_board: false,
        overrides_independent_acceptance: false,
      },
      senior_user_benefits_acceptance: byRole('senior_user'),
      senior_supplier_feasibility_resources_quality: byRole('senior_supplier'),
      executive_business_case_owner: primaryOf('executive'),
      sponsor_charter_signer: primaryOf('sponsor'),
      escalation_path: ['project_manager', 'pmo', 'board', 'committee'],
    },
    triggers: [
      'change_linked', 'stakeholders_notified_once', 'tolerance_exceeded',
      'governance_decision', 'baseline_refreeze_on_approval',
      'critical_path_recalculate', 'dashboard_refresh',
    ],
    automation: {
      notify_once_per_stakeholder: true,
      recalculate: ['critical_path', 'milestone', 'gate', 'pmo_dashboard'],
      new_baseline_only_on_approved_change: input.touchesFrozenBaseline,
      previous_baseline_retained: true,
    },
    dashboard: settings.dashboard_reflect
      ? {
          project_id: input.projectId,
          pending_change_decisions: 1,
          decision_body: decisionBody,
          affected_items: input.affected.length,
          stakeholders_to_notify: notify.size,
        }
      : null,
  };
}
