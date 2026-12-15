import { createHash } from 'node:crypto';
import type { Plc22Field, Plc22Op } from './persisted';
import { PLC_TELECOM_TEMPLATE } from '../plc-core';

/**
 * Project initiation (تأسيس المشروع) on carrier #3916, inside the existing
 * plc-creation22 surface. One form, reached from the projects list or from
 * PMO; an accepted request opens or resumes exactly one draft. This module
 * owns only the initiation card rules: it links to the records that own
 * each plan (business case, budget, risk, resources, contracts, PLC copy,
 * acceptance) and never copies those plans into a second register.
 * Steering Committee formation, meetings and decisions are recorded here,
 * but every decision is taken on the existing gate / quorum engine
 * (pmo_stage_gate_decide + approval quorum policies); there is no parallel
 * decision or quorum calculator. Brief / Charter / PID are generated views
 * over the frozen initiation version, never edited in place. AI/Ask may
 * only propose a draft (values, place, attributes, relations, diff,
 * sources) for a permitted human to review and approve; it never submits,
 * approves or activates.
 */
/**
 * Initiation scope on this carrier: INIT-01 (one flow/card, classification
 * and tailoring), INIT-06 (Steering Committee as an explicit formation —
 * the one new item that takes the unified reference total to 429) and
 * INIT-08 (acceptance / handover / closure / benefit links). The plc22
 * item codes on the operations below remain the persisted-door and
 * permission-grid keys of this carrier; INIT-06 is not a second register,
 * table or decision engine.
 */
export const INITIATION_ITEMS = {
  flowCard: 'INIT-01',
  steeringCommittee: 'INIT-06',
  acceptanceHandoverClosureBenefits: 'INIT-08',
  steeringCommitteeIsExplicitNewItem: true,
  unifiedReferenceTotal: 429,
} as const;

export const INITIATION_FORM_ROUTE = '/pmo/plc-creation';
export const INITIATION_ENTRY_POINTS = [
  { from: 'projects-list', route: `${INITIATION_FORM_ROUTE}?from=projects-list` },
  { from: 'pmo', route: `${INITIATION_FORM_ROUTE}?from=pmo` },
  { from: 'accepted-request', route: `${INITIATION_FORM_ROUTE}?from=accepted-request` },
] as const;

export const INITIATION_SETTINGS_DEFAULTS: Record<string, unknown> = {
  initiationRequireSteeringForActivation: true,
  initiationRequirePlcCopyForActivation: true,
  initiationRequireCardCompleteForSubmit: true,
  steeringMinVotingMembers: 3,
  steeringQuorumFraction: 0.5,
  steeringMeetingCadenceDays: 30,
  steeringApprovalMode: 'quorum',
  steeringDelegateAllowed: true,
  steeringSubstituteAllowed: true,
  steeringConflictRecusalRequired: true,
  initiationMandatoryKeys: [] as string[],
  aiInitiationDraftOnly: true,
};

export const INITIATION_LOCKED = {
  directActiveForbidden: true,
  approvalSeparateFromActivation: true,
  charterGeneratedOnly: true,
  steeringUsesExistingGateQuorum: true,
  aiCanSubmit: false,
  aiCanApprove: false,
  aiCanActivate: false,
  plansCopiedIntoCard: false,
} as const;

/** First save: identity and classification captured when the draft opens. */
export const INITIATION_FIRST_SAVE_FIELDS = [
  'code', 'title', 'projectType', 'size', 'riskLevel', 'portfolio',
  'source', 'plcTemplate', 'plcTemplateVersion',
] as const;

export type InitiationRequirementLevel = 'mandatory' | 'optional';
export type InitiationEntryState =
  | 'satisfied' | 'missing' | 'not_applicable' | 'exempted';

export interface InitiationRequirement {
  key: string;
  labelEn: string;
  labelAr: string;
  /** The record kind that owns this plan; the card links, never copies. */
  ownerRecordKind: string;
  ownerRoute: string;
  closingRole: string;
  defaultLevel: InitiationRequirementLevel;
  /** When the requirement becomes mandatory by type/size/risk/settings. */
  mandatoryWhen: string;
}

export const INITIATION_REQUIREMENTS: InitiationRequirement[] = [
  { key: 'identity', labelEn: 'Identity and classification', labelAr: 'الهوية والتصنيف', ownerRecordKind: 'project_draft', ownerRoute: INITIATION_FORM_ROUTE, closingRole: 'project_manager', defaultLevel: 'mandatory', mandatoryWhen: 'always (first save)' },
  { key: 'business_case', labelEn: 'Business case / feasibility', labelAr: 'دراسة الجدوى وحالة العمل', ownerRecordKind: 'demand_business_case', ownerRoute: '/pmo-demands', closingRole: 'sponsor', defaultLevel: 'mandatory', mandatoryWhen: 'always; updated review, never the intake copy' },
  { key: 'scope', labelEn: 'Scope in/out and deliverables', labelAr: 'النطاق والمخرجات', ownerRecordKind: 'scope_wbs', ownerRoute: '/pmo/plc-creation', closingRole: 'project_manager', defaultLevel: 'mandatory', mandatoryWhen: 'always' },
  { key: 'benefits', labelEn: 'Benefits and measures', labelAr: 'المنافع ومقاييسها', ownerRecordKind: 'benefit_review', ownerRoute: '/pmo', closingRole: 'sponsor', defaultLevel: 'mandatory', mandatoryWhen: 'always; follow-up owner and date before closure' },
  { key: 'budget_funding', labelEn: 'Budget and funding', labelAr: 'الميزانية والتمويل', ownerRecordKind: 'finance_budget', ownerRoute: '/pmo', closingRole: 'finance', defaultLevel: 'mandatory', mandatoryWhen: 'always, or an approved exemption with reason' },
  { key: 'schedule', labelEn: 'Milestones and target dates', labelAr: 'المعالم والتواريخ المستهدفة', ownerRecordKind: 'schedule_baseline', ownerRoute: '/pmo/plc-creation', closingRole: 'project_manager', defaultLevel: 'mandatory', mandatoryWhen: 'always' },
  { key: 'risks', labelEn: 'Initial risks and assumptions', labelAr: 'المخاطر والافتراضات الأولية', ownerRecordKind: 'risk_register', ownerRoute: '/pmo', closingRole: 'risk_owner', defaultLevel: 'mandatory', mandatoryWhen: 'risk level medium or high, or size large' },
  { key: 'resources', labelEn: 'Resources and capacity', labelAr: 'الموارد والسعة', ownerRecordKind: 'resource_plan', ownerRoute: '/pmo', closingRole: 'resource_manager', defaultLevel: 'optional', mandatoryWhen: 'size large or shared scarce resources' },
  { key: 'procurement', labelEn: 'Procurement and contracts', labelAr: 'المشتريات والعقود', ownerRecordKind: 'contract', ownerRoute: '/pmo', closingRole: 'procurement', defaultLevel: 'optional', mandatoryWhen: 'external delivery or contract value above threshold' },
  { key: 'stakeholders', labelEn: 'Stakeholders and communications', labelAr: 'أصحاب المصلحة والاتصالات', ownerRecordKind: 'stakeholder_register', ownerRoute: '/pmo/plc-creation', closingRole: 'project_manager', defaultLevel: 'optional', mandatoryWhen: 'external stakeholders or regulatory touchpoints' },
  { key: 'steering_committee', labelEn: 'Steering Committee formed', labelAr: 'تشكيل اللجنة التوجيهية', ownerRecordKind: 'steering_committee', ownerRoute: INITIATION_FORM_ROUTE, closingRole: 'sponsor', defaultLevel: 'mandatory', mandatoryWhen: 'by policy: large size, high risk, regulatory/strategic type, or stored settings; not every small project' },
  { key: 'roles_permissions', labelEn: 'Roles and permissions matrix', labelAr: 'مصفوفة الأدوار والصلاحيات', ownerRecordKind: 'permission_matrix', ownerRoute: INITIATION_FORM_ROUTE, closingRole: 'pmo', defaultLevel: 'mandatory', mandatoryWhen: 'always; frozen with the submitted version' },
  { key: 'plc_lifecycle', labelEn: 'PLC project copy, stages and gates', labelAr: 'نسخة دورة الحياة والمراحل والبوابات', ownerRecordKind: 'plc_project_copy', ownerRoute: '/pmo/plc-creation', closingRole: 'pmo', defaultLevel: 'mandatory', mandatoryWhen: 'always; published template version pinned' },
  { key: 'acceptance', labelEn: 'Acceptance criteria', labelAr: 'معايير القبول', ownerRecordKind: 'acceptance_test', ownerRoute: '/pmo/plc-creation', closingRole: 'project_manager', defaultLevel: 'mandatory', mandatoryWhen: 'always; traced requirement to acceptance' },
  { key: 'handover_closure', labelEn: 'Handover, closure and benefits plan', labelAr: 'خطة التسليم والإغلاق والمنافع', ownerRecordKind: 'handover_closure', ownerRoute: '/pmo/plc-creation', closingRole: 'operations_lead', defaultLevel: 'optional', mandatoryWhen: 'operational service continues after delivery' },
];

export interface InitiationEntry {
  key: string;
  level?: InitiationRequirementLevel;
  state?: InitiationEntryState;
  ownerRecordId?: string;
  owner?: string;
  reason?: string;
  exemptionApprover?: string;
  exemptionExpiresAt?: string;
}

export interface InitiationDeficiency {
  key: string;
  labelEn: string;
  labelAr: string;
  level: InitiationRequirementLevel;
  state: InitiationEntryState;
  ownerRecordKind: string;
  /** Direct link to the owning record (or its creation place); no copy. */
  link: string;
  closingRole: string;
  owner: string;
  problem: string;
}

/**
 * Assess the initiation card. A mandatory entry is satisfied only by a
 * linked owner record, a reasoned not-applicable, or an exemption with
 * reason, approver and a future expiry. Optional gaps never block.
 * Safety / acceptance / separation-of-duties can never be exempted.
 */
/** Entries that can never be downgraded, marked not-applicable or exempted. */
export const INITIATION_LOCKED_MANDATORY = [
  'identity', 'roles_permissions', 'acceptance',
] as const;
/** Steering Committee is formed by policy (type/size/risk/settings), not
 * for every small project; when policy requires it, it cannot be exempted. */

export function assessInitiationCard(input: {
  entries: InitiationEntry[];
  projectType?: string;
  size?: string;
  riskLevel?: string;
  now?: string;
  settings?: Record<string, unknown>;
}): Record<string, unknown> {
  const now = input.now ? Date.parse(input.now) : Date.now();
  const byKey = new Map(input.entries.map((e) => [e.key, e]));
  const deficiencies: InitiationDeficiency[] = [];
  // Tailoring (INIT-01): classification (type/size/risk) and the stored
  // plc22.creation settings only ever raise an entry to mandatory; a
  // caller-supplied level can never downgrade a mandatory default, and
  // the locked entries stay mandatory under every tailoring.
  const settingsMandatory = new Set(
    Array.isArray(input.settings?.initiationMandatoryKeys)
      ? (input.settings.initiationMandatoryKeys as unknown[]).map(String)
      : String(input.settings?.initiationMandatoryKeys ?? '')
        .split(',').map((x) => x.trim()).filter(Boolean));
  const type = (input.projectType ?? '').toLowerCase();
  const external = /external|vendor|contract|outsourc/.test(type);
  const regulatory = /regulat|compliance|licen[cs]e|safety/.test(type);
  const operational = /operation|service|support|maintenance/.test(type);
  const rows = INITIATION_REQUIREMENTS.map((req) => {
    const e = byKey.get(req.key) ?? { key: req.key };
    let level: InitiationRequirementLevel =
      req.defaultLevel === 'mandatory' || e.level === 'mandatory'
        ? 'mandatory' : 'optional';
    if ((INITIATION_LOCKED_MANDATORY as readonly string[]).includes(req.key)) level = 'mandatory';
    if (settingsMandatory.has(req.key)) level = 'mandatory';
    if (req.key === 'risks' && (input.riskLevel === 'high' || input.riskLevel === 'medium' || input.size === 'large' || regulatory)) level = 'mandatory';
    if ((req.key === 'resources' || req.key === 'procurement') && (input.size === 'large' || external)) level = 'mandatory';
    if (req.key === 'stakeholders' && (external || regulatory)) level = 'mandatory';
    if (req.key === 'steering_committee'
      && (input.size === 'large' || input.riskLevel === 'high' || regulatory
        || /strategic|program/.test(type))) level = 'mandatory';
    if (req.key === 'handover_closure' && (operational || input.size === 'large')) level = 'mandatory';
    const state: InitiationEntryState = e.state
      ?? (e.ownerRecordId ? 'satisfied' : 'missing');
    let problem = '';
    if (state === 'satisfied' && !e.ownerRecordId) problem = 'satisfied needs a linked owner record, not a copied plan';
    if (state === 'missing') problem = 'owner record not linked yet';
    if (state === 'not_applicable'
      && ((INITIATION_LOCKED_MANDATORY as readonly string[]).includes(req.key)
        || (req.key === 'steering_committee' && level === 'mandatory'))) {
      problem = 'this requirement can never be not-applicable';
    } else if (state === 'not_applicable' && !e.reason?.trim()) problem = 'not-applicable needs a shown reason';
    if (state === 'exempted') {
      if ((INITIATION_LOCKED_MANDATORY as readonly string[]).includes(req.key)
        || (req.key === 'steering_committee' && level === 'mandatory')) {
        problem = 'this requirement can never be exempted';
      } else if (!e.reason?.trim() || !e.exemptionApprover?.trim()) {
        problem = 'exemption needs reason and approver';
      } else if (!e.exemptionExpiresAt || Date.parse(e.exemptionExpiresAt) <= now) {
        problem = 'exemption needs a future expiry; an expired exemption satisfies nothing';
      }
    }
    const satisfied = !problem && state !== 'missing';
    const row = {
      key: req.key, labelEn: req.labelEn, labelAr: req.labelAr, level, state,
      ownerRecordKind: req.ownerRecordKind,
      ownerRecordId: e.ownerRecordId ?? null,
      link: e.ownerRecordId
        ? `${req.ownerRoute}?record=${encodeURIComponent(e.ownerRecordId)}`
        : `${req.ownerRoute}?initiation=${encodeURIComponent(req.key)}`,
      closingRole: req.closingRole, owner: e.owner ?? '', satisfied,
      mandatoryWhen: req.mandatoryWhen, plansCopied: false,
    };
    if (!satisfied && level === 'mandatory') {
      deficiencies.push({ ...row, problem: problem || 'mandatory initiation entry is open' });
    }
    return row;
  });
  return {
    initiationItem: INITIATION_ITEMS.flowCard,
    classification: { projectType: input.projectType ?? null,
      size: input.size ?? null, riskLevel: input.riskLevel ?? null },
    tailoring: 'type/size/risk and stored settings only raise entries to mandatory; locked entries never downgrade, never not-applicable, never exempted',
    rows, deficiencies,
    complete: deficiencies.length === 0,
    mandatoryOpen: deficiencies.length,
    optionalOpen: rows.filter((r) => !r.satisfied && r.level === 'optional').length,
    oneCard: true, plansCopiedIntoCard: false,
    relations: INITIATION_REQUIREMENTS.map((r) => `initiation_card -> ${r.ownerRecordKind} (link only)`),
    triggers: [
      'owner_record_linked -> re-assess card, notify closing owner of remaining gaps',
      'exemption_expired -> entry reopens as a deficiency, never auto-approved',
      'card_complete -> submit may freeze the version; approval and activation stay separate',
      'deficiency_ageing -> escalate to sponsor and PMO queue, expiry never approves',
    ],
    automation: 'existing plc22 trigger tick + notification outbox; no parallel engine',
  };
}

/** Role / permission matrix for initiation. AI/Ask is draft-proposal only. */
export const INITIATION_ROLE_MATRIX: Record<string, string[]> = {
  sponsor: ['create_draft', 'edit_initiation', 'exempt', 'steering_member', 'view'],
  executive: ['approve_frozen', 'exempt', 'steering_member', 'steering_decide', 'view', 'view_audit'],
  steering_chair: ['steering_chair', 'steering_decide', 'approve_frozen', 'view'],
  steering_member: ['steering_member', 'steering_decide', 'view'],
  steering_secretary: ['edit_initiation', 'review', 'view'],
  project_manager: ['create_draft', 'edit_initiation', 'submit', 'view'],
  pmo: ['create_draft', 'edit_initiation', 'review', 'activate', 'view', 'view_audit'],
  engineer: ['edit_initiation', 'review', 'view'],
  finance: ['edit_initiation', 'review', 'view'],
  risk_owner: ['edit_initiation', 'review', 'view'],
  resource_manager: ['edit_initiation', 'review', 'view'],
  operations_lead: ['review', 'view'],
  admin: ['administer_settings', 'review', 'view', 'view_audit'],
  user: ['create_draft', 'view'],
  viewer: ['view'],
  ai_ask: ['ai_propose_draft'],
};

export function assessInitiationRoleAction(input: {
  role: string; action: string; creator?: string; actor?: string;
}): Record<string, unknown> {
  const allowed = INITIATION_ROLE_MATRIX[input.role] ?? [];
  let decision = allowed.includes(input.action) ? 'allowed' : 'refused_by_matrix';
  if (input.role === 'ai_ask' && ['submit', 'approve_frozen', 'activate', 'exempt', 'steering_decide'].includes(input.action)) {
    decision = 'refused_ai_draft_only';
  }
  if (input.action === 'approve_frozen' && input.creator && input.actor === input.creator) {
    decision = 'refused_creator_cannot_approve';
  }
  if (input.role === 'admin'
    && ['approve_frozen', 'activate', 'steering_decide', 'exempt'].includes(input.action)) {
    // Admin administers settings and audit; approval, activation and
    // steering decisions stay with their owners on the quorum engine.
    decision = 'refused_admin_no_approval_bypass';
  }
  return { decision, role: input.role, action: input.action, matrix: INITIATION_ROLE_MATRIX,
    serverGridStillApplies: true };
}

export interface SteeringMember {
  userId: string; role: string; voting?: boolean;
  /** This person sits as the named delegate of a voting member. */
  delegateFor?: string;
  /** This person is the named substitute of a voting member. */
  substituteFor?: string;
  /** Declared conflict of interest: recused from the affected decision. */
  conflictDeclared?: boolean;
}

/**
 * Steering Committee formation. Decisions themselves are NOT calculated
 * here: a meeting decision must reference the existing gate decision or
 * quorum policy that took it, with quorum met on that engine.
 */
export function assessSteeringCommittee(input: {
  members: SteeringMember[];
  cadenceDays?: number;
  settings?: Record<string, unknown>;
}): Record<string, unknown> {
  const minVoting = Number(input.settings?.steeringMinVotingMembers ?? 3) || 3;
  const rawFraction = Number(input.settings?.steeringQuorumFraction ?? 0.5);
  const quorumFraction = rawFraction > 0 && rawFraction <= 1 ? rawFraction : 0.5;
  const delegateAllowed = input.settings?.steeringDelegateAllowed !== false;
  const substituteAllowed = input.settings?.steeringSubstituteAllowed !== false;
  const roles = new Set(input.members.map((m) => m.role));
  const voting = input.members.filter((m) => m.voting !== false
    && ['chair', 'sponsor', 'executive', 'member'].includes(m.role)
    && !m.delegateFor && !m.substituteFor);
  const votingIds = new Set(voting.map((m) => m.userId));
  const problems: string[] = [];
  if (!roles.has('chair')) problems.push('chair required');
  if (!roles.has('sponsor') && !roles.has('executive')) problems.push('sponsor (executive) required');
  if (!roles.has('project_manager')) problems.push('project manager required (non-voting presenter)');
  if (!roles.has('secretary')) problems.push('secretary required for minutes and decisions');
  if (voting.length < minVoting) problems.push(`at least ${minVoting} voting members required`);
  const ids = input.members.map((m) => m.userId);
  if (new Set(ids).size !== ids.length) problems.push('a person holds one committee seat');
  for (const m of input.members) {
    if (m.voting === true && ['admin', 'pmo', 'secretary', 'steering_secretary',
      'observer', 'project_manager'].includes(m.role)) {
      problems.push(`${m.role} does not vote by office`);
    }
    if (m.delegateFor) {
      if (!delegateAllowed) problems.push('delegates are disabled by settings');
      if (!votingIds.has(m.delegateFor)) problems.push(`delegate ${m.userId} must name a voting member`);
      if (m.delegateFor === m.userId) problems.push('a member cannot delegate to themselves');
    }
    if (m.substituteFor) {
      if (!substituteAllowed) problems.push('substitutes are disabled by settings');
      if (!votingIds.has(m.substituteFor)) problems.push(`substitute ${m.userId} must name a voting member`);
      if (m.substituteFor === m.userId) problems.push('a member cannot substitute for themselves');
    }
    if (m.delegateFor && m.substituteFor) {
      problems.push(`${m.userId} cannot be both delegate and substitute on one seat`);
    }
  }
  const cadenceDays = input.cadenceDays
    ?? Number(input.settings?.steeringMeetingCadenceDays ?? 30);
  if (!(cadenceDays > 0)) problems.push('meeting cadence must be positive');
  return {
    initiationItem: INITIATION_ITEMS.steeringCommittee,
    explicitNewItem: true,
    unifiedReferenceTotal: INITIATION_ITEMS.unifiedReferenceTotal,
    formed: problems.length === 0, problems,
    members: input.members, votingMembers: voting.length,
    delegates: input.members.filter((m) => m.delegateFor)
      .map((m) => ({ userId: m.userId, delegateFor: m.delegateFor })),
    substitutes: input.members.filter((m) => m.substituteFor)
      .map((m) => ({ userId: m.userId, substituteFor: m.substituteFor })),
    conflictDeclared: input.members.filter((m) => m.conflictDeclared)
      .map((m) => m.userId),
    quorumNeeded: Math.max(1, Math.ceil(voting.length * quorumFraction)),
    quorumFraction,
    approvalMode: String(input.settings?.steeringApprovalMode ?? 'quorum'),
    cadenceDays,
    decisionEngine: 'existing_gate_quorum', parallelEngine: false,
    meetingRecord: 'minutes, attendance, decisions and actions link to the committee record',
    relations: [
      'steering_committee -> project initiation card (INIT-01)',
      'steering_decision -> existing gate decision / quorum policy (reference only)',
      'steering_committee -> PMO queue and Dashboard context',
    ],
    triggers: [
      'committee_formed -> initiation card steering entry may be satisfied; activation still separate',
      'meeting_due -> notify chair, secretary and members through the notification outbox',
      'conflict_declared -> member recused from that decision and its quorum count',
    ],
  };
}

export function assessSteeringDecision(input: {
  committeeFormed: boolean;
  presentVoting: number;
  quorumNeeded: number;
  gateDecisionId?: string;
  quorumPolicyId?: string;
  quorumMetOnEngine?: boolean;
  decision?: string;
  reason?: string;
  /** Voting members present, when named; delegates/substitutes sit for them. */
  presentMemberIds?: string[];
  delegateForIds?: string[];
  substituteForIds?: string[];
  conflictedMemberIds?: string[];
  settings?: Record<string, unknown>;
  /** True only when live vote rows were read server-side (database door). */
  liveVotesVerified?: boolean;
}): Record<string, unknown> {
  const problems: string[] = [];
  if (!input.liveVotesVerified) {
    problems.push('preview only: record the decision through the live steering vote door; caller-claimed quorum records nothing');
  }
  if (!input.committeeFormed) problems.push('committee is not formed');
  const conflicted = new Set(input.conflictedMemberIds ?? []);
  const seated = new Set([
    ...(input.presentMemberIds ?? []),
    ...(input.delegateForIds ?? []),
    ...(input.substituteForIds ?? []),
  ]);
  // A conflicted member is recused: their seat never counts toward quorum
  // for that decision, whether they attend in person or by delegate.
  const effectivePresent = seated.size
    ? [...seated].filter((id) => !conflicted.has(id)).length
    : Math.max(0, input.presentVoting - conflicted.size);
  if (input.settings?.steeringDelegateAllowed === false
    && (input.delegateForIds?.length ?? 0) > 0) {
    problems.push('delegates are disabled by settings');
  }
  if (input.settings?.steeringSubstituteAllowed === false
    && (input.substituteForIds?.length ?? 0) > 0) {
    problems.push('substitutes are disabled by settings');
  }
  if (effectivePresent < input.quorumNeeded) problems.push('quorum not present');
  if (!input.gateDecisionId && !input.quorumPolicyId) {
    problems.push('decision must reference the existing gate decision or quorum policy that took it');
  }
  if (!input.quorumMetOnEngine) problems.push('quorum must be met on the existing engine, never calculated here');
  if (!input.decision?.trim() || !input.reason?.trim()) problems.push('decision and reason required');
  return {
    initiationItem: INITIATION_ITEMS.steeringCommittee,
    recorded: problems.length === 0, problems,
    effectivePresent, recused: [...conflicted],
    decisionEngine: 'existing_gate_quorum', createsGateDecision: false,
    liveVotesOnly: true, minutesIsDecision: false, previewOnly: !input.liveVotesVerified,
    gateDecisionId: input.gateDecisionId ?? null,
    quorumPolicyId: input.quorumPolicyId ?? null,
    triggers: ['steering_decision_recorded -> notify members, PMO queue and gate pack; activation still separate'],
  };
}

/** Brief / Charter / PID: generated views over the frozen version only. */
export function buildInitiationGeneratedViews(input: {
  projectCode: string; title: string; frozenVersion?: string;
  fingerprint?: string; ownerId?: string; sponsorId?: string;
  scopeIn?: string[]; scopeOut?: string[];
  ownerLinks?: Record<string, string>;
  plcTemplate?: string; plcTemplateVersion?: string;
}): Record<string, unknown> {
  const gaps: string[] = [];
  if (!input.frozenVersion) gaps.push('frozen initiation version required; a draft generates no official view');
  if (!input.ownerId) gaps.push('owner required');
  if (!input.sponsorId) gaps.push('sponsor required');
  if (!input.scopeIn?.length) gaps.push('scope-in required');
  const base = {
    projectCode: input.projectCode, title: input.title,
    frozenVersion: input.frozenVersion ?? null,
    ownerId: input.ownerId ?? null, sponsorId: input.sponsorId ?? null,
    scopeIn: input.scopeIn ?? [], scopeOut: input.scopeOut ?? [],
    ownerLinks: input.ownerLinks ?? {},
    plc: {
      template: input.plcTemplate ?? null,
      templateVersion: input.plcTemplateVersion ?? null,
      stages: PLC_TELECOM_TEMPLATE.map((s) => ({
        code: s.code, gateKey: s.gateKey, ownerRole: s.ownerRole, mandatory: s.mandatory })),
    },
    generatedOnly: true, editableInPlace: false,
    changeRoute: 'edit the initiation card, submit a new frozen version, regenerate',
    gaps, issuable: gaps.length === 0,
  };
  const view = (kind: string, sections: string[]) => {
    const v = { kind, sections, ...base };
    return { ...v, fingerprint: createHash('sha256').update(JSON.stringify(v)).digest('hex') };
  };
  return {
    brief: view('generated_project_brief', ['identity', 'business_case', 'scope', 'benefits']),
    charter: view('generated_charter_view', ['identity', 'sponsor', 'owner', 'scope', 'steering_committee', 'plc_lifecycle']),
    pid: view('generated_pid_view', ['identity', 'scope', 'schedule', 'budget_funding', 'risks', 'resources', 'roles_permissions', 'acceptance', 'handover_closure']),
    generatedOnly: true, editableInPlace: false, gaps, issuable: gaps.length === 0,
  };
}

/** PMO / Dashboard / acceptance context; drafts never enter execution. */
export function buildInitiationContext(input: {
  state: string; mandatoryOpen?: number; nextGate?: string;
  steeringFormed?: boolean; nextSteeringMeeting?: string;
  acceptanceRecordId?: string; handoverRecordId?: string;
  closureRecordId?: string; benefitReviewId?: string;
  benefitOwner?: string; benefitReviewDate?: string;
}): Record<string, unknown> {
  const inPreparation = ['draft', 'review', 'returned', 'approved-inactive'].includes(input.state);
  // INIT-08: typed links to the records that own acceptance, handover,
  // closure and benefits — linked, never copied into the initiation card.
  const link = (kind: string, id?: string) => ({
    kind, recordId: id ?? null, linked: Boolean(id?.trim()),
    route: id?.trim()
      ? `${INITIATION_FORM_ROUTE}?record=${encodeURIComponent(id.trim())}`
      : `${INITIATION_FORM_ROUTE}?initiation=${kind}`,
  });
  const links = [
    link('acceptance_test', input.acceptanceRecordId),
    link('handover', input.handoverRecordId),
    link('closure', input.closureRecordId),
    link('benefit_review', input.benefitReviewId),
  ];
  const blockers: string[] = [];
  if (['closed', 'benefits'].includes(input.state)) {
    if (!input.acceptanceRecordId?.trim()) blockers.push('technical acceptance record must be linked before closure; go-live never substitutes it');
    if (!input.handoverRecordId?.trim()) blockers.push('handover record must be linked before closure');
    if (!input.benefitOwner?.trim() || !input.benefitReviewDate?.trim()) {
      blockers.push('benefits follow-up owner and review date required before closure');
    }
  }
  return {
    initiationItem: INITIATION_ITEMS.acceptanceHandoverClosureBenefits,
    state: input.state,
    pmoQueue: inPreparation ? 'initiation_queue' : 'portfolio',
    dashboardCard: {
      shown: true, contextOnly: true,
      mandatoryOpen: input.mandatoryOpen ?? 0,
      nextGate: input.nextGate ?? null,
      steeringFormed: input.steeringFormed ?? false,
      nextSteeringMeeting: input.nextSteeringMeeting ?? null,
      acceptanceLinked: links[0]?.linked ?? false,
      handoverLinked: links[1]?.linked ?? false,
      closureLinked: links[2]?.linked ?? false,
      benefitReviewLinked: links[3]?.linked ?? false,
    },
    excludedFrom: inPreparation
      ? ['project-switcher', 'execution', 'indicators', 'global-search', 'operational-reports'] : [],
    links, blockers,
    benefitFollowUp: { owner: input.benefitOwner ?? null,
      reviewDate: input.benefitReviewDate ?? null },
    relations: [
      'requirement -> acceptance_test (trace, plc-requirement-trace)',
      'acceptance -> handover -> closure (separate evidence, separate decisions)',
      'closure -> benefit_review (owner and review date before closure)',
      'initiation_context -> PMO queue and Dashboard card (context only)',
    ],
    triggers: [
      'acceptance_linked -> re-assess initiation card and gate pack',
      'handover_ready -> notify operations lead and PMO queue; closure never automatic',
      'benefit_review_due -> notify benefit owner through the notification outbox',
    ],
    automation: 'existing plc22 trigger tick + notification outbox; no parallel engine',
    acceptanceContext: 'requirement -> acceptance -> handover -> closure trace (plc-requirement-trace); go-live never substitutes acceptance',
    closureContext: 'closure readiness assessed here; the closure decision stays with its owner, never automatic',
    directActiveForbidden: true,
  };
}

/** AI/Ask: draft proposal only, human review/approve by permission. */
export function assessAiInitiationDraft(input: {
  proposedValues?: string; place?: string; attributes?: string;
  relations?: string; diff?: string; sources?: string;
  requestedAction?: string; reviewer?: string; reviewerPermitted?: boolean;
  reviewDecision?: string;
}): Record<string, unknown> {
  const problems: string[] = [];
  if (!input.proposedValues?.trim()) problems.push('proposed values required');
  if (!input.place?.trim()) problems.push('proposed place required');
  if (!input.diff?.trim()) problems.push('diff against the current card required');
  if (!input.sources?.trim()) problems.push('sources required for every proposed value');
  const forbidden = ['submit', 'approve', 'activate', 'send', 'exempt', 'steering_decide']
    .includes(input.requestedAction ?? '');
  if (forbidden) problems.push('AI/Ask never submits, sends, approves, exempts or activates');
  if (['approve', 'reject'].includes(input.reviewDecision ?? '')
    && !(input.reviewer && input.reviewerPermitted)) {
    problems.push('review/approve needs a permitted human reviewer (server-derived permission)');
  }
  const reviewed = Boolean(input.reviewer && input.reviewerPermitted
    && ['approve', 'reject'].includes(input.reviewDecision ?? ''));
  return {
    decision: problems.length ? 'draft_proposal_incomplete'
      : reviewed && input.reviewDecision === 'approve' ? 'draft_approved_by_human'
      : reviewed ? 'draft_rejected_by_human' : 'draft_proposal_only',
    problems, applied: false,
    appliesOnlyAfterHumanApprove: true,
    proposed: {
      values: input.proposedValues ?? '', place: input.place ?? '',
      attributes: input.attributes ?? '', relations: input.relations ?? '',
      diff: input.diff ?? '', sources: input.sources ?? '',
    },
    aiCanSubmit: false, aiCanApprove: false, aiCanActivate: false,
  };
}

const f = (name: string, label_en: string, label_ar: string,
  type: Plc22Field['type'] = 'text', options?: string[]): Plc22Field =>
  ({ name, label_en, label_ar, type, ...(options ? { options } : {}) });

/** Typed initiation operations on the same form / same persisted doors. */
export const INITIATION_OPS: Plc22Op[] = [
  { op: 'initiation-card', item: 'PLC-061', write: true, fields: [
    f('project', 'Project code', 'رمز المشروع'),
    f('projectType', 'Project type', 'نوع المشروع'),
    f('size', 'Size', 'الحجم', 'select', ['small', 'medium', 'large']),
    f('riskLevel', 'Risk level', 'مستوى الخطر', 'select', ['low', 'medium', 'high']),
    f('entries', 'Entries: key|level|state|ownerRecordId|owner|reason|exemptionApprover|exemptionExpiresAt per line', 'بنود التأسيس', 'textarea')] },
  { op: 'initiation-generated-views', item: 'PLC-044', write: true, fields: [
    f('projectCode', 'Project code', 'رمز المشروع'),
    f('title', 'Project title', 'عنوان المشروع'),
    f('frozenVersion', 'Frozen initiation version', 'نسخة التأسيس المجمدة'),
    f('ownerId', 'Owner', 'المالك'),
    f('sponsorId', 'Sponsor', 'الراعي'),
    f('scopeIn', 'Scope in (comma separated)', 'داخل النطاق'),
    f('scopeOut', 'Scope out (comma separated)', 'خارج النطاق'),
    f('plcTemplate', 'PLC template', 'قالب دورة الحياة'),
    f('plcTemplateVersion', 'PLC template version', 'نسخة قالب دورة الحياة')] },
  { op: 'steering-committee', item: 'PLC-045', write: true, fields: [
    f('project', 'Project code', 'رمز المشروع'),
    f('members', 'Members: userId:role[:delegateFor|substituteFor|conflict] per line (chair/sponsor/executive/project_manager/secretary/member/observer)', 'الأعضاء والمفوضون والبدلاء وتعارض المصالح', 'textarea'),
    f('cadenceDays', 'Meeting cadence days', 'دورية الاجتماعات بالأيام', 'number')] },
  { op: 'steering-decision', item: 'PLC-046', write: true, fields: [
    f('project', 'Project code', 'رمز المشروع'),
    f('committeeFormed', 'Committee formed', 'اللجنة مشكلة', 'boolean'),
    f('presentVoting', 'Voting members present', 'الأعضاء المصوتون الحاضرون', 'number'),
    f('quorumNeeded', 'Quorum needed', 'النصاب المطلوب', 'number'),
    f('gateDecisionId', 'Existing gate decision id', 'معرف قرار البوابة القائم'),
    f('quorumPolicyId', 'Existing quorum policy id', 'معرف سياسة النصاب القائمة'),
    f('quorumMetOnEngine', 'Quorum met on existing engine', 'النصاب متحقق في المحرك القائم', 'boolean'),
    f('presentMemberIds', 'Present voting member ids (comma separated)', 'معرفات الأعضاء المصوتين الحاضرين'),
    f('delegateForIds', 'Seats sat by delegate (comma separated)', 'مقاعد يشغلها مفوض'),
    f('substituteForIds', 'Seats sat by substitute (comma separated)', 'مقاعد يشغلها بديل'),
    f('conflictedMemberIds', 'Conflicted member ids, recused (comma separated)', 'معرفات الأعضاء ذوي تعارض المصالح'),
    f('decision', 'Decision', 'القرار', 'textarea'),
    f('reason', 'Reason', 'السبب', 'textarea')] },
  { op: 'initiation-role-matrix', item: 'PLC-048', write: true, fields: [
    f('role', 'Role', 'الدور', 'select', Object.keys(INITIATION_ROLE_MATRIX)),
    f('action', 'Action', 'الإجراء', 'select',
      ['create_draft', 'edit_initiation', 'submit', 'approve_frozen', 'activate',
       'exempt', 'steering_chair', 'steering_member', 'steering_decide',
       'review', 'view', 'view_audit', 'administer_settings', 'ai_propose_draft']),
    f('creator', 'Creator', 'المنشئ'),
    f('actor', 'Actor', 'المنفذ')] },
  { op: 'ai-initiation-draft', item: 'PLC-059', write: true, fields: [
    f('project', 'Project code', 'رمز المشروع'),
    f('proposedValues', 'Proposed values', 'القيم المقترحة', 'textarea'),
    f('place', 'Proposed place', 'المكان المقترح'),
    f('attributes', 'Proposed attributes', 'الخصائص المقترحة', 'textarea'),
    f('relations', 'Proposed relations', 'العلاقات المقترحة', 'textarea'),
    f('diff', 'Diff against current card', 'الفرق عن البطاقة الحالية', 'textarea'),
    f('sources', 'Sources', 'المصادر', 'textarea'),
    f('requestedAction', 'Requested action', 'الإجراء المطلوب', 'select',
      ['propose_draft', 'submit', 'approve', 'activate', 'send']),
    f('reviewer', 'Human reviewer', 'المراجع البشري'),
    f('reviewerPermitted', 'Reviewer permitted', 'المراجع مصرح', 'boolean'),
    f('reviewDecision', 'Review decision', 'قرار المراجعة', 'select', ['pending', 'approve', 'reject'])] },
  { op: 'initiation-context', item: 'PLC-043', write: true, fields: [
    f('project', 'Project code', 'رمز المشروع'),
    f('state', 'Project state', 'حالة المشروع', 'select',
      ['draft', 'review', 'returned', 'approved-inactive', 'active', 'suspended', 'cancelled', 'closed', 'benefits']),
    f('mandatoryOpen', 'Mandatory deficiencies open', 'نواقص إلزامية مفتوحة', 'number'),
    f('nextGate', 'Next PLC gate', 'بوابة دورة الحياة التالية'),
    f('steeringFormed', 'Steering Committee formed', 'اللجنة التوجيهية مشكلة', 'boolean'),
    f('nextSteeringMeeting', 'Next steering meeting', 'الاجتماع التوجيهي التالي'),
    f('acceptanceRecordId', 'Acceptance record id', 'معرف سجل القبول'),
    f('handoverRecordId', 'Handover record id', 'معرف سجل التسليم'),
    f('closureRecordId', 'Closure record id', 'معرف سجل الإغلاق'),
    f('benefitReviewId', 'Benefit review record id', 'معرف سجل مراجعة المنافع'),
    f('benefitOwner', 'Benefits follow-up owner', 'مالك متابعة المنافع'),
    f('benefitReviewDate', 'Benefits review date', 'تاريخ مراجعة المنافع')] },
];
