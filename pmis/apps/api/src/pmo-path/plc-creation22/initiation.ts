import { createHash } from 'node:crypto';

/**
 * Project initiation package + Steering Committee formation (INIT-01,
 * INIT-08 and the #3916 governance part of INIT-07; decisions 317-320).
 *
 * This is not a second methodology and it claims no PMI/PRINCE2 compliance:
 * one initiation card over the existing PLC creation surface, the existing
 * project/project-member records, the real Users and permission grid, the
 * stored plc22.creation settings, events/audit and the notification outbox.
 * Business issues the Mandate, appoints one Executive and sets Project
 * Tolerances. The primary Sponsor is that Executive functionally, signs the
 * Charter and delegates the Project Manager. The Board/Steering Committee
 * represents Executive, Senior User and Senior Supplier interests. The PM
 * works inside Stage Tolerances, the team inside Work Packages, Assurance is
 * independent, and PMO Controlling (the default) governs above the PM
 * without daily leadership or bypassing Sponsor/Board/independent acceptance.
 * Directive needs explicit Admin activation in settings and still cannot
 * bypass those approvals. AI/Ask is analysis and Draft only.
 */
export const INITIATION_ACTIONS = [
  'create', 'read', 'edit_draft', 'review', 'approve', 'reject', 'return',
  'escalate', 'delegate', 'deputise', 'vote', 'veto', 'activate',
  'accept', 'close', 'administer',
] as const;
export const INITIATION_SCOPES = [
  'system', 'organization', 'portfolio', 'project', 'stage', 'work_package', 'record',
] as const;
export const PMO_MODES = ['supportive', 'controlling', 'directive', 'strategic'] as const;

export interface InitiationRole {
  code: string; label_en: string; label_ar: string;
  actions: string[]; scopes: string[]; responsibility_en: string; responsibility_ar: string;
}
const role = (code: string, label_en: string, label_ar: string, actions: string[],
  scopes: string[], responsibility_en: string, responsibility_ar: string): InitiationRole =>
  ({ code, label_en, label_ar, actions, scopes, responsibility_en, responsibility_ar });

/** Actual project roles. Admins add more through settings.customRoles. */
const INITIATION_ROLES: InitiationRole[] = [
  role('admin', 'Admin', 'مسؤول النظام', ['administer', 'read', 'escalate'], ['system', 'organization'], 'Settings, role catalogue and explicit Directive activation; no approval bypass.', 'الإعدادات وكتالوج الأدوار وتفعيل Directive صراحة؛ بلا تجاوز اعتماد.'),
  role('executive_sponsor', 'Executive / primary Sponsor', 'التنفيذي / الراعي الرئيسي', ['read', 'review', 'approve', 'reject', 'return', 'escalate', 'delegate', 'vote', 'veto'], ['portfolio', 'project'], 'One accountable Executive: owns Business Case, signs Charter, delegates PM, funds and decides escalations.', 'تنفيذي واحد مسؤول: مالك Business Case، يوقع Charter، يفوض مدير المشروع، يمول ويحسم التصعيد.'),
  role('sponsor', 'Sponsor', 'راعٍ', ['read', 'review', 'escalate', 'delegate'], ['portfolio', 'project', 'stage'], 'Additional sponsor under the one primary Sponsor; no double accountability.', 'راعٍ إضافي تحت الراعي الرئيسي الواحد؛ بلا مساءلة مزدوجة.'),
  role('steering_chair', 'Steering Committee chair', 'رئيس اللجنة العليا', ['read', 'review', 'approve', 'reject', 'return', 'escalate', 'vote'], ['project'], 'Chairs the formed committee, quorum and decision record.', 'يرأس اللجنة المشكلة والنصاب وسجل القرار.'),
  role('steering_member', 'Steering Committee member', 'عضو اللجنة العليا', ['read', 'review', 'vote', 'escalate'], ['project'], 'Votes within the declared interest, authority and conflict rules.', 'يصوت ضمن المصلحة والسلطة وقواعد تضارب المصالح المعلنة.'),
  role('steering_secretary', 'Steering Committee secretary', 'سكرتير اللجنة العليا', ['read', 'review', 'escalate'], ['project'], 'Agenda, attendance and minutes; minutes are a record, never a decision; no vote by office.', 'الأجندة والحضور والمحضر؛ المحضر سجل لا قرار؛ لا صوت بحكم المنصب.'),
  role('observer', 'Observer', 'مراقب', ['read'], ['project'], 'Reads the committee pack and minutes; never votes.', 'يقرأ حزمة اللجنة والمحضر؛ لا يصوت أبدًا.'),
  role('senior_user', 'Senior User', 'المستخدم الأعلى', ['read', 'review', 'vote', 'accept', 'escalate'], ['project', 'stage'], 'Requirements, benefits and independent acceptance interest.', 'مصلحة المتطلبات والمنافع والقبول المستقل.'),
  role('senior_supplier', 'Senior Supplier', 'المورد الأعلى', ['read', 'review', 'vote', 'escalate'], ['project', 'stage'], 'Feasibility, resources and quality interest.', 'مصلحة الجدوى والموارد والجودة.'),
  role('pmo', 'PMO', 'مكتب إدارة المشاريع', ['read', 'review', 'escalate', 'delegate'], ['organization', 'portfolio', 'project'], 'Controlling by default: governance, gates, assurance support and escalation above the PM; no daily leadership and no Sponsor/Board/acceptance bypass.', 'ضابط افتراضيًا: حوكمة وبوابات ودعم ضمان وتصعيد فوق مدير المشروع؛ بلا قيادة يومية أو تجاوز راعٍ/لجنة/قبول.'),
  role('project_manager', 'Project Manager', 'مدير المشروع', ['create', 'read', 'edit_draft', 'review', 'escalate', 'delegate'], ['project', 'stage'], 'Daily delivery inside Stage Tolerances; escalates forecast breach before it happens.', 'تنفيذ يومي داخل سماح المرحلة؛ يصعد التجاوز المتوقع قبل حدوثه.'),
  role('engineer', 'Engineer', 'مهندس', ['read', 'edit_draft', 'escalate'], ['stage', 'work_package', 'record'], 'Engineering work inside assigned Work Packages and tolerances.', 'عمل هندسي داخل حزم العمل والسماح المسندة.'),
  role('team_member', 'Team member', 'عضو فريق', ['read', 'edit_draft', 'escalate'], ['work_package', 'record'], 'Delivery inside assigned Work Packages.', 'تنفيذ داخل حزم العمل المسندة.'),
  role('quality', 'Quality', 'الجودة', ['read', 'review', 'escalate'], ['project', 'stage', 'work_package'], 'Quality criteria, inspection and corrective-action effectiveness.', 'معايير الجودة والفحص وفعالية الإجراءات التصحيحية.'),
  role('finance', 'Finance', 'المالية', ['read', 'review', 'escalate'], ['portfolio', 'project', 'stage'], 'Funding, cost, benefits value and financial tolerance.', 'التمويل والكلفة وقيمة المنافع والسماح المالي.'),
  role('acceptance', 'Acceptance', 'القبول', ['read', 'review', 'accept', 'reject', 'return'], ['project', 'stage', 'record'], 'Independent acceptance against criteria and evidence.', 'قبول مستقل مقابل المعايير والأدلة.'),
  role('operations', 'Operations', 'التشغيل', ['read', 'review', 'accept', 'escalate'], ['project', 'stage'], 'Operational readiness, handover and benefits in service.', 'جاهزية التشغيل والتسليم والمنافع في الخدمة.'),
  role('contractor', 'Contractor', 'مقاول', ['read', 'edit_draft', 'escalate'], ['work_package', 'record'], 'Contracted delivery inside scope, evidence and tolerances.', 'تنفيذ متعاقد داخل النطاق والأدلة والسماح.'),
  role('assurance', 'Independent Assurance', 'الضمان المستقل', ['read', 'review', 'escalate'], ['organization', 'portfolio', 'project', 'stage'], 'Independent assurance; never the PM or delivery team for the same scope.', 'ضمان مستقل؛ لا يكون مدير المشروع أو فريق التنفيذ للنطاق نفسه.'),
];

export const INITIATION_DEFAULTS: Record<string, unknown> = {
  enabled: true,
  pmoMode: 'controlling',
  directiveAdminActivated: false,
  customRoles: [],
  steeringRequiredFor: { sizes: ['large'], risks: ['high', 'critical'], types: ['strategic', 'program'] },
  businessCaseRequiredFor: { sizes: ['medium', 'large'], risks: ['medium', 'high', 'critical'], types: ['delivery', 'program', 'strategic', 'operations'] },
  charterRequired: true,
  sponsorDeputyRequired: true,
  seniorUserRequiredWhenSteering: true,
  seniorSupplierRequiredWhenSteering: true,
  assuranceRequiredFor: { sizes: ['large'], risks: ['high', 'critical'] },
  qualityRequired: true, financeRequired: true, acceptanceRequired: true,
  operationsRequiredFor: { types: ['delivery', 'operations', 'program'] },
  contractorRequiredWhenExternal: true,
  quorumPercent: 50,
  majorityRule: 'simple_majority_of_eligible_votes',
  vetoInterests: ['executive'],
  conflictRecusal: true,
  deputyMayVote: true,
  delegationLimitsRequired: true,
  secretaryRequiredWhenSteering: true,
  minutesIsDecision: false,
  liveVotesOnly: true,
  silenceIsApproval: false,
  reviewDeadlineDays: 10,
  escalationAfterDays: 3,
  meetingCadence: 'monthly_and_exception',
  meetingCadenceDays: 30,
  decisionPackLeadDays: 3,
  minutesDueDays: 2,
  followUpsRequiredFor: ['initiation_package', 'business_case', 'charter',
    'stage_gate', 'exception', 'closure', 'benefits', 'steering'],
  defaultQuorumPolicyId: null,
  exceptionEscalationRequired: true,
  authorityLimits: { costPct: 5, scheduleDays: 14, scopeChange: 'board', qualityWaiver: 'board', benefitShortfallPct: 5 },
  tolerances: {
    project: { costPct: 10, scheduleDays: 30, benefitShortfallPct: 10, riskExposure: 'high' },
    stage: { costPct: 5, scheduleDays: 14, benefitShortfallPct: 5, riskExposure: 'medium' },
    workPackage: { costPct: 2, scheduleDays: 5, benefitShortfallPct: 0, riskExposure: 'low' },
  },
  ai: {
    enabled: true, draftOnly: true, requireSources: true, requireConfidence: true,
    partialDiff: true, undoBeforeApproval: true,
    surfaces: ['initiation_card', 'steering_committee', 'pmo_dashboard', 'business_case', 'charter', 'gate', 'acceptance', 'closure', 'benefits'],
    forbidden: ['approve', 'reject', 'send', 'activate', 'publish', 'verify_evidence', 'change_evidence', 'commit'],
  },
  traceRequired: ['requirement', 'acceptance', 'gate', 'closure', 'benefit'],
};

export type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const arr = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const bool = (v: unknown): boolean => v === true;

/** Roles that never vote by office, however the seat payload is written. */
const NON_VOTING_ROLE_CODES = ['admin', 'pmo', 'steering_secretary',
  'observer', 'project_manager'] as const;
const MAJORITY_RULES = ['simple_majority_of_eligible_votes',
  'simple_majority_of_quorum_base', 'two_thirds_of_eligible_votes',
  'two_thirds_of_quorum_base', 'unanimous_of_eligible_votes'] as const;
const majorityRank = (v: unknown): number =>
  Math.max(0, (MAJORITY_RULES as readonly string[]).indexOf(str(v)));
/** Meeting frequency: a lower layer may meet more often, never less. */
const CADENCE_RANK: Record<string, number> = {
  exception_only: 0, quarterly: 1, monthly: 2, monthly_and_exception: 3, weekly: 4 };
/** PMO oversight strength: a lower layer may strengthen, never weaken. */
const PMO_MODE_RANK: Record<string, number> = {
  supportive: 0, controlling: 1, strategic: 2, directive: 3 };
const AUTHORITY_RANK: Record<string, number> = {
  project_manager: 0, pm: 0, pmo: 1, sponsor: 2, board: 3 };
const RISK_RANK: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const strArr = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
const unionArr = (a: unknown, b: unknown): string[] =>
  [...new Set([...strArr(a), ...strArr(b)])];
const REQUIRED_FOR_KEYS = ['steeringRequiredFor', 'businessCaseRequiredFor',
  'assuranceRequiredFor', 'operationsRequiredFor'] as const;
const TOLERANCE_LEVELS = ['project', 'stage', 'workPackage'] as const;
const TOLERANCE_METRICS = ['costPct', 'scheduleDays', 'benefitShortfallPct'] as const;

/**
 * Deep completion of a partial stored initiation document: every nested
 * key completes from the document itself first and the code defaults
 * second, so a partial layer (for example authorityLimits with only
 * costPct, tolerances with one level, or ai with only enabled) never
 * drops a sibling key and never relaxes a constraint by omission. The
 * SQL plc22_initiation_policy_complete is the exact mirror of this.
 */
export function completeInitiationPolicy(raw: unknown): Json {
  const src = obj(raw);
  const out: Json = { ...INITIATION_DEFAULTS, ...src };
  for (const k of REQUIRED_FOR_KEYS) {
    const d = obj(INITIATION_DEFAULTS[k]); const v = obj(src[k]);
    const merged: Json = { ...d, ...v };
    for (const dim of ['sizes', 'risks', 'types']) {
      merged[dim] = Array.isArray(v[dim]) ? strArr(v[dim]) : strArr(d[dim]);
    }
    out[k] = merged;
  }
  out.authorityLimits = { ...obj(INITIATION_DEFAULTS.authorityLimits),
    ...obj(src.authorityLimits) };
  const tolSrc = obj(src.tolerances); const tol: Json = { ...tolSrc };
  for (const level of TOLERANCE_LEVELS) {
    tol[level] = { ...obj(obj(INITIATION_DEFAULTS.tolerances)[level]),
      ...obj(tolSrc[level]) };
  }
  out.tolerances = tol;
  out.ai = { ...obj(INITIATION_DEFAULTS.ai), ...obj(src.ai), draftOnly: true };
  return out;
}
/** Deep-apply a global (Admin) layer over a completed base: nested
 * documents merge key by key, so a partial nested document completes
 * from the base instead of replacing it wholesale. */
const applyGlobalLayer = (base: Json, overlay: Json): Json => {
  const out: Json = { ...base, ...overlay };
  for (const k of REQUIRED_FOR_KEYS) {
    if (overlay[k] !== undefined) {
      out[k] = { ...obj(base[k]), ...obj(overlay[k]) };
    }
  }
  if (overlay.authorityLimits !== undefined) {
    out.authorityLimits = { ...obj(base.authorityLimits),
      ...obj(overlay.authorityLimits) };
  }
  if (overlay.tolerances !== undefined) {
    const tol: Json = { ...obj(base.tolerances) };
    for (const level of TOLERANCE_LEVELS) {
      if (obj(overlay.tolerances)[level] !== undefined) {
        tol[level] = { ...obj(obj(base.tolerances)[level]),
          ...obj(obj(overlay.tolerances)[level]) };
      }
    }
    for (const [level, v] of Object.entries(obj(overlay.tolerances))) {
      if (!(TOLERANCE_LEVELS as readonly string[]).includes(level)) tol[level] = v;
    }
    out.tolerances = tol;
  }
  if (overlay.ai !== undefined) {
    out.ai = { ...obj(base.ai), ...obj(overlay.ai), draftOnly: true };
  }
  return completeInitiationPolicy(out);
};
const authorityMin = (a: unknown, b: unknown): Json => {
  // The base completes from defaults before capping, so a missing higher
  // limit never lets a lower layer set an unbounded one, and every base
  // key survives a partial overlay.
  const x = { ...obj(INITIATION_DEFAULTS.authorityLimits), ...obj(a) };
  const y = obj(b); const out: Json = { ...x };
  for (const k of TOLERANCE_METRICS) {
    if (typeof y[k] === 'number') {
      out[k] = typeof x[k] === 'number' ? Math.min(x[k] as number, y[k] as number) : y[k];
    }
  }
  for (const k of ['scopeChange', 'qualityWaiver']) {
    // Only a strictly higher authority tightens; unknown values never relax.
    if ((AUTHORITY_RANK[str(y[k])] ?? -1) > (AUTHORITY_RANK[str(x[k])] ?? -1)) out[k] = y[k];
  }
  return out;
};
const aiTighten = (a: unknown, b: unknown): Json => {
  // A partial base ai document completes from defaults first, so its
  // safeguards are the default safeguards, never written back as false.
  const x = { ...obj(INITIATION_DEFAULTS.ai), ...obj(a) };
  const y = obj(b); const out: Json = { ...x };
  // AI can only be narrowed below: off stays off, safeguards stay on
  // (OR), surfaces only shrink (intersection), forbidden actions only
  // grow (union), draft-only locked.
  out.enabled = x.enabled === true && y.enabled !== false;
  out.draftOnly = true;
  for (const k of ['requireSources', 'requireConfidence', 'partialDiff', 'undoBeforeApproval']) {
    out[k] = x[k] === true || y[k] === true;
  }
  if (Array.isArray(y.surfaces)) {
    const allowed = new Set(strArr(x.surfaces));
    out.surfaces = strArr(y.surfaces).filter((s) => allowed.has(s));
  } else out.surfaces = strArr(x.surfaces);
  out.forbidden = unionArr(x.forbidden, y.forbidden);
  return out;
};
const requiredForUnion = (a: unknown, b: unknown): Json => {
  const x = obj(a); const y = obj(b); const out: Json = { ...x };
  for (const k of ['sizes', 'risks', 'types']) out[k] = unionArr(x[k], y[k]);
  return out;
};
const toleranceMin = (a: unknown, b: unknown): Json => {
  // Every level and metric of the completed base survives; a partial
  // overlay touches only the levels/metrics it names, each capped by
  // min(base, overlay), and risk exposure only moves to a lower rank.
  const base = completeInitiationPolicy({ tolerances: obj(a) }).tolerances as Json;
  const y = obj(b); const out: Json = { ...base };
  for (const level of TOLERANCE_LEVELS) {
    const xl = obj(base[level]); const yl = obj(y[level]);
    const merged: Json = { ...xl };
    for (const k of TOLERANCE_METRICS) {
      if (typeof yl[k] === 'number') {
        merged[k] = typeof xl[k] === 'number'
          ? Math.min(xl[k] as number, yl[k] as number) : yl[k];
      }
    }
    if ((RISK_RANK[str(yl.riskExposure)] ?? 99) < (RISK_RANK[str(xl.riskExposure)] ?? 99)) {
      merged.riskExposure = yl.riskExposure;
    }
    out[level] = merged;
  }
  return out;
};

/**
 * Stored initiation policy is authoritative. The global (Admin) layer may
 * set the policy; tenant/project layers may only tighten it, and the role
 * and user layers never carry governance policy at all (the same rule the
 * database doors enforce on save, resolve and plc22_initiation_policy),
 * so no lower layer can relax steeringRequiredFor, quorum, majority,
 * veto, deputy, cadence, authority limits, enabled, PMO mode, AI or
 * tolerance rules set above it.
 */
export function mergeInitiationLayers(
  layers: Array<{ scope?: string; value?: Json }>): Json {
  let policy: Json = completeInitiationPolicy(INITIATION_DEFAULTS);
  let globalSeen = false;
  for (const layer of layers) {
    const scope = str(layer.scope) || 'global';
    if (scope === 'user' || scope === 'role') continue; // governance is not a role/user preference
    const overlay = obj(obj(layer.value).initiation);
    if (!Object.keys(overlay).length) continue;
    if (scope === 'global' && !globalSeen) {
      policy = applyGlobalLayer(policy, overlay);
      globalSeen = true;
      continue;
    }
    // Tighten-only merge against the completed accumulated base: the
    // result starts as the base itself, so every base key survives and
    // a lower layer can only tighten the keys named below.
    const base = completeInitiationPolicy(policy);
    const next: Json = { ...base };
    if (typeof overlay.quorumPercent === 'number') {
      next.quorumPercent = Math.max(num(base.quorumPercent) || 50, overlay.quorumPercent);
    }
    if (majorityRank(overlay.majorityRule) > majorityRank(base.majorityRule)) {
      next.majorityRule = overlay.majorityRule;
    }
    if (overlay.vetoInterests !== undefined) {
      next.vetoInterests = unionArr(base.vetoInterests, overlay.vetoInterests);
    }
    next.deputyMayVote = base.deputyMayVote === true && overlay.deputyMayVote !== false;
    for (const k of REQUIRED_FOR_KEYS) {
      if (overlay[k] !== undefined) next[k] = requiredForUnion(base[k], overlay[k]);
    }
    for (const k of ['charterRequired', 'sponsorDeputyRequired',
      'seniorUserRequiredWhenSteering', 'seniorSupplierRequiredWhenSteering',
      'qualityRequired', 'financeRequired', 'acceptanceRequired',
      'contractorRequiredWhenExternal', 'conflictRecusal',
      'delegationLimitsRequired', 'secretaryRequiredWhenSteering',
      'exceptionEscalationRequired']) {
      next[k] = base[k] === true || overlay[k] === true;
    }
    for (const k of ['reviewDeadlineDays', 'escalationAfterDays',
      'decisionPackLeadDays', 'minutesDueDays', 'meetingCadenceDays']) {
      if (typeof overlay[k] === 'number' && typeof base[k] === 'number') {
        next[k] = Math.min(base[k] as number, overlay[k] as number);
      }
    }
    if (overlay.tolerances !== undefined) {
      next.tolerances = toleranceMin(base.tolerances, overlay.tolerances);
    }
    if (overlay.followUpsRequiredFor !== undefined) {
      next.followUpsRequiredFor = unionArr(base.followUpsRequiredFor, overlay.followUpsRequiredFor);
    }
    if (overlay.traceRequired !== undefined) {
      next.traceRequired = unionArr(base.traceRequired, overlay.traceRequired);
    }
    // Cadence, authority limits, enabled, PMO mode and AI tighten only:
    // a lower layer meets more often, delegates less, switches nothing
    // back on, weakens no oversight and widens no AI surface.
    if ((CADENCE_RANK[str(overlay.meetingCadence)] ?? -1)
        > (CADENCE_RANK[str(base.meetingCadence)] ?? -1)) {
      next.meetingCadence = overlay.meetingCadence;
    }
    if (overlay.authorityLimits !== undefined) {
      next.authorityLimits = authorityMin(base.authorityLimits, overlay.authorityLimits);
    }
    next.enabled = base.enabled === true && overlay.enabled !== false;
    const overlayModeRank: number = str(overlay.pmoMode) === 'directive'
        && base.directiveAdminActivated !== true
      ? (PMO_MODE_RANK.controlling ?? -1) : (PMO_MODE_RANK[str(overlay.pmoMode)] ?? -1);
    if (overlayModeRank > (PMO_MODE_RANK[str(base.pmoMode)] ?? -1)) {
      next.pmoMode = overlay.pmoMode;
    }
    if (overlay.ai !== undefined) next.ai = aiTighten(base.ai, overlay.ai);
    next.silenceIsApproval = false;
    next.minutesIsDecision = false;
    next.liveVotesOnly = true;
    next.exceptionEscalationRequired = true;
    // Directive activation and the default quorum policy are Admin/global
    // decisions; a lower layer cannot grant or swap them.
    next.directiveAdminActivated = base.directiveAdminActivated;
    next.defaultQuorumPolicyId = base.defaultQuorumPolicyId ?? null;
    next.customRoles = base.customRoles;
    policy = completeInitiationPolicy(next);
  }
  return initiationSettings({ initiation: policy });
}

/** Problems in a proposed stored initiation policy layer (Admin save). */
export function validateInitiationPolicy(raw: Json): string[] {
  const problems: string[] = [];
  const p = obj(raw.initiation ?? raw);
  if (p.quorumPercent !== undefined
    && !(typeof p.quorumPercent === 'number' && p.quorumPercent >= 1 && p.quorumPercent <= 100)) {
    problems.push('quorumPercent must be 1..100');
  }
  if (p.majorityRule !== undefined
    && !(MAJORITY_RULES as readonly string[]).includes(str(p.majorityRule))) {
    problems.push(`majorityRule must be one of ${MAJORITY_RULES.join(', ')}`);
  }
  const interests = ['executive', 'senior_user', 'senior_supplier', 'finance',
    'risk', 'quality', 'operations', 'contractor', 'member'];
  if (p.vetoInterests !== undefined
    && (!Array.isArray(p.vetoInterests) || p.vetoInterests.some((x) => !interests.includes(String(x))))) {
    problems.push('vetoInterests must be committee interests');
  }
  if (p.meetingCadence !== undefined && !['weekly', 'monthly', 'quarterly',
    'monthly_and_exception', 'exception_only'].includes(str(p.meetingCadence))) {
    problems.push('meetingCadence is not a known cadence');
  }
  for (const k of ['reviewDeadlineDays', 'escalationAfterDays',
    'decisionPackLeadDays', 'minutesDueDays', 'meetingCadenceDays']) {
    if (p[k] !== undefined && !(typeof p[k] === 'number' && p[k] > 0 && p[k] <= 365)) {
      problems.push(`${k} must be 1..365`);
    }
  }
  if (p.pmoMode !== undefined && !(PMO_MODES as readonly string[]).includes(str(p.pmoMode))) {
    problems.push(`pmoMode must be one of ${PMO_MODES.join(', ')}`);
  }
  if (p.enabled !== undefined && typeof p.enabled !== 'boolean') {
    problems.push('enabled must be a boolean');
  }
  if (p.authorityLimits !== undefined) {
    const limits = obj(p.authorityLimits);
    for (const k of ['costPct', 'scheduleDays', 'benefitShortfallPct']) {
      if (limits[k] !== undefined
        && !(typeof limits[k] === 'number' && limits[k] >= 0 && limits[k] <= 36500)) {
        problems.push(`authorityLimits.${k} must be a non-negative number`);
      }
    }
    for (const k of ['scopeChange', 'qualityWaiver']) {
      if (limits[k] !== undefined && !(str(limits[k]) in AUTHORITY_RANK)) {
        problems.push(`authorityLimits.${k} must name an authority`);
      }
    }
  }
  if (p.ai !== undefined && (typeof p.ai !== 'object' || p.ai === null || Array.isArray(p.ai))) {
    problems.push('ai must be a settings object');
  }
  if (p.ai !== undefined && typeof p.ai === 'object' && p.ai !== null && !Array.isArray(p.ai)) {
    const ai = obj(p.ai);
    for (const k of ['enabled', 'requireSources', 'requireConfidence',
      'partialDiff', 'undoBeforeApproval']) {
      if (ai[k] !== undefined && typeof ai[k] !== 'boolean') {
        problems.push(`ai.${k} must be a boolean`);
      }
    }
    for (const k of ['surfaces', 'forbidden']) {
      if (ai[k] !== undefined && (!Array.isArray(ai[k])
        || (ai[k] as unknown[]).some((x) => typeof x !== 'string'))) {
        problems.push(`ai.${k} must be an array of strings`);
      }
    }
  }
  // A partial initiation document is accepted and deep-completed on
  // read/merge; what is present must still be well-typed, so a malformed
  // nested value can never relax a higher constraint by omission.
  if (p.tolerances !== undefined) {
    if (typeof p.tolerances !== 'object' || p.tolerances === null || Array.isArray(p.tolerances)) {
      problems.push('tolerances must be a settings object');
    } else {
      for (const level of TOLERANCE_LEVELS) {
        const lvl = obj(p.tolerances)[level];
        if (lvl === undefined) continue;
        if (typeof lvl !== 'object' || lvl === null || Array.isArray(lvl)) {
          problems.push(`tolerances.${level} must be a settings object`);
          continue;
        }
        for (const k of TOLERANCE_METRICS) {
          const v = obj(lvl)[k];
          if (v !== undefined && !(typeof v === 'number' && v >= 0 && v <= 36500)) {
            problems.push(`tolerances.${level}.${k} must be a non-negative number`);
          }
        }
        const risk = obj(lvl).riskExposure;
        if (risk !== undefined && !(str(risk) in RISK_RANK)) {
          problems.push(`tolerances.${level}.riskExposure must name a risk rank`);
        }
      }
    }
  }
  for (const k of REQUIRED_FOR_KEYS) {
    if (p[k] === undefined) continue;
    if (typeof p[k] !== 'object' || p[k] === null || Array.isArray(p[k])) {
      problems.push(`${k} must be a settings object`);
      continue;
    }
    for (const dim of ['sizes', 'risks', 'types']) {
      const v = obj(p[k])[dim];
      if (v !== undefined && (!Array.isArray(v)
        || (v as unknown[]).some((x) => typeof x !== 'string'))) {
        problems.push(`${k}.${dim} must be an array of strings`);
      }
    }
  }
  for (const k of ['charterRequired', 'sponsorDeputyRequired',
    'seniorUserRequiredWhenSteering', 'seniorSupplierRequiredWhenSteering',
    'qualityRequired', 'financeRequired', 'acceptanceRequired',
    'contractorRequiredWhenExternal', 'conflictRecusal', 'deputyMayVote',
    'delegationLimitsRequired', 'secretaryRequiredWhenSteering',
    'directiveAdminActivated']) {
    if (p[k] !== undefined && typeof p[k] !== 'boolean') {
      problems.push(`${k} must be a boolean`);
    }
  }
  if (p.defaultQuorumPolicyId !== undefined && p.defaultQuorumPolicyId !== null
    && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(str(p.defaultQuorumPolicyId))) {
    problems.push('defaultQuorumPolicyId must be a quorum policy id or null');
  }
  return problems;
}

export function initiationSettings(raw: Json): Json {
  const s = completeInitiationPolicy(obj(raw.initiation ?? raw));
  // Locked safety rules cannot be relaxed by a lower settings layer.
  s.silenceIsApproval = false;
  s.minutesIsDecision = false;
  s.liveVotesOnly = true;
  s.exceptionEscalationRequired = true;
  if (!(MAJORITY_RULES as readonly string[]).includes(str(s.majorityRule))) {
    s.majorityRule = 'simple_majority_of_eligible_votes';
  }
  s.quorumPercent = Math.max(1, Math.min(100, num(s.quorumPercent) || 50));
  if (s.pmoMode === 'directive' && s.directiveAdminActivated !== true) s.pmoMode = 'controlling';
  return s;
}
export function roleCatalogue(settings: Json): InitiationRole[] {
  const custom = arr(settings.customRoles).filter((r) => /^[a-z][a-z0-9_]{1,60}$/.test(str(r.code)))
    .map((r) => role(str(r.code), str(r.label_en) || str(r.code), str(r.label_ar) || str(r.code),
      (Array.isArray(r.actions) ? r.actions.map(String) : ['read']).filter((a) => (INITIATION_ACTIONS as readonly string[]).includes(a)),
      (Array.isArray(r.scopes) ? r.scopes.map(String) : ['project']).filter((a) => (INITIATION_SCOPES as readonly string[]).includes(a)),
      str(r.responsibility_en), str(r.responsibility_ar)));
  const seen = new Set(INITIATION_ROLES.map((r) => r.code));
  return [...INITIATION_ROLES, ...custom.filter((r) => !seen.has(r.code))];
}
const requiredBy = (ruleRaw: unknown, identity: Json): boolean => {
  const r = obj(ruleRaw);
  return (Array.isArray(r.sizes) && r.sizes.includes(str(identity.size)))
    || (Array.isArray(r.risks) && r.risks.includes(str(identity.risk)))
    || (Array.isArray(r.types) && r.types.includes(str(identity.type)));
};

export interface Deficiency {
  code: string; section: string; field: string; owner_role: string;
  link: string; message_en: string; message_ar: string; severity: 'mandatory' | 'warning';
}
export function validateInitiationPackage(payloadRaw: Json, settingsRaw: Json): {
  deficiencies: Deficiency[]; steering_required: boolean; business_case_required: boolean;
  primary_sponsor_id: string; project_manager_id: string; fingerprint: string;
} {
  const p = obj(payloadRaw); const settings = initiationSettings(settingsRaw);
  const identity = obj(p.identity); const mandate = obj(p.mandate);
  const businessCase = obj(p.businessCase); const charter = obj(p.charter);
  const governance = obj(p.governance); const steering = obj(p.steering);
  const assignments = arr(p.assignments); const members = arr(steering.members);
  const evidence = arr(p.evidence); const trace = arr(p.trace);
  const roles = new Map(roleCatalogue(settings).map((r) => [r.code, r]));
  const out: Deficiency[] = [];
  const add = (code: string, section: string, field: string, owner_role: string,
    message_en: string, message_ar: string, severity: Deficiency['severity'] = 'mandatory') =>
    out.push({ code, section, field, owner_role, severity, message_en, message_ar,
      link: `/pmo/plc-creation?initiation=${encodeURIComponent(section + ':' + field)}` });

  for (const [field, label] of [['code', 'project code'], ['nameEn', 'English name'], ['type', 'project type'], ['size', 'project size'], ['risk', 'project risk']] as const) {
    if (!str(identity[field])) add('identity_missing', 'identity', field, 'project_manager', `Missing ${label}.`, `ينقص ${label}.`);
  }
  // Multi-methodology (97033): the creation selection persists to
  // projects.delivery_methodology on approval; absent means waterfall.
  if (identity.deliveryMethodology !== undefined
    && !['waterfall', 'scrum', 'kanban', 'hybrid'].includes(str(identity.deliveryMethodology))) {
    add('methodology_invalid', 'identity', 'deliveryMethodology', 'project_manager',
      'Delivery methodology must be waterfall, scrum, kanban or hybrid.',
      'منهجية التسليم يجب أن تكون waterfall أو scrum أو kanban أو hybrid.');
  }
  const boardCfg = obj(identity.agileBoardConfig);
  const sprintDays = num(obj(boardCfg.scrum).sprint_length_days);
  if (obj(boardCfg.scrum).sprint_length_days !== undefined && (sprintDays < 1 || sprintDays > 60)) {
    add('methodology_config_invalid', 'identity', 'agileBoardConfig.scrum.sprint_length_days',
      'project_manager', 'Sprint length must be 1-60 days.', 'طول السبرنت يجب أن يكون 1-60 يومًا.');
  }
  const wipLimit = num(obj(obj(boardCfg.kanban).wip_limits).in_progress);
  if (obj(obj(boardCfg.kanban).wip_limits).in_progress !== undefined && (wipLimit < 1 || wipLimit > 1000)) {
    add('methodology_config_invalid', 'identity', 'agileBoardConfig.kanban.wip_limits.in_progress',
      'project_manager', 'Kanban WIP limit must be 1-1000.', 'حد WIP يجب أن يكون 1-1000.');
  }
  const fixFlex = num(obj(boardCfg.hybrid).fix_flex_tolerance_percent);
  if (obj(boardCfg.hybrid).fix_flex_tolerance_percent !== undefined && (fixFlex < 0 || fixFlex > 100)) {
    add('methodology_config_invalid', 'identity', 'agileBoardConfig.hybrid.fix_flex_tolerance_percent',
      'project_manager', 'Fix/Flex tolerance must be 0-100%.', 'سماحية Fix/Flex يجب أن تكون 0-100%.');
  }
  if (identity.handoverMode !== undefined
    && !['standard', 'agile_release', 'hybrid_stage_gate'].includes(str(identity.handoverMode))) {
    add('handover_mode_invalid', 'identity', 'handoverMode', 'project_manager',
      'Handover mode must be standard, agile_release or hybrid_stage_gate.',
      'وضع التسليم يجب أن يكون standard أو agile_release أو hybrid_stage_gate.');
  }
  const byRole = (code: string) => assignments.filter((a) => str(a.roleCode) === code && str(a.userId));
  const primarySponsors = assignments.filter((a) => ['executive_sponsor'].includes(str(a.roleCode)) && bool(a.isPrimary) && str(a.userId));
  const sponsors = assignments.filter((a) => ['executive_sponsor', 'sponsor'].includes(str(a.roleCode)) && str(a.userId));
  const primarySponsorId = primarySponsors.length === 1 ? str(primarySponsors[0]?.userId) : '';
  if (sponsors.length === 0) add('sponsor_missing', 'assignments', 'sponsor', 'executive_sponsor', 'Every project needs an assigned Sponsor user.', 'كل مشروع يحتاج مستخدم Sponsor معينًا.');
  if (primarySponsors.length !== 1) add('primary_sponsor_not_one', 'assignments', 'executive_sponsor', 'executive_sponsor', 'Exactly one primary Sponsor/Executive is accountable.', 'مسؤول رئيسي واحد فقط Sponsor/Executive.');
  if (primarySponsorId && settings.sponsorDeputyRequired === true
    && !str(primarySponsors[0]?.deputyUserId)) {
    add('sponsor_deputy_missing', 'assignments', 'deputyUserId', 'executive_sponsor', 'Primary Sponsor needs a named deputy.', 'الراعي الرئيسي يحتاج بديلًا مسمى.');
  }
  const pms = byRole('project_manager');
  const pmId = pms.length ? str((pms.find((a) => bool(a.isPrimary)) ?? pms[0])?.userId) : '';
  if (!pmId) add('pm_missing', 'assignments', 'project_manager', 'executive_sponsor', 'Assign an actual Project Manager user.', 'عيّن مستخدم مدير مشروع فعليًا.');
  if (pmId && primarySponsors.some((a) => str(a.userId) === pmId)) add('pm_is_sponsor', 'assignments', 'project_manager', 'executive_sponsor', 'Project Manager and primary Sponsor must be different users.', 'مدير المشروع والراعي الرئيسي يجب أن يكونا مستخدمين مختلفين.');

  if (!str(mandate.source) || !str(mandate.appointedExecutiveId)) {
    add('mandate_missing', 'mandate', 'source', 'executive_sponsor', 'Business Mandate and appointed Executive are required.', 'Business Mandate وتعيين Executive مطلوبان.');
  }
  if (primarySponsorId && str(mandate.appointedExecutiveId) && str(mandate.appointedExecutiveId) !== primarySponsorId) {
    add('mandate_executive_mismatch', 'mandate', 'appointedExecutiveId', 'executive_sponsor', 'Mandate Executive must be the primary Sponsor functionally.', 'Executive في Mandate يجب أن يكون الراعي الرئيسي وظيفيًا.');
  }
  const businessCaseRequired = requiredBy(settings.businessCaseRequiredFor, identity);
  if (businessCaseRequired) {
    for (const field of ['problem', 'options', 'benefits', 'costs', 'risks', 'assumptions']) {
      const v = businessCase[field];
      if (!(str(v) || (Array.isArray(v) && v.length))) add('business_case_missing', 'businessCase', field, 'executive_sponsor', `Business Case ${field} is required.`, `Business Case: ${field} مطلوب.`);
    }
    if (primarySponsorId && str(businessCase.ownerId) !== primarySponsorId) {
      add('business_case_owner', 'businessCase', 'ownerId', 'executive_sponsor', 'Primary Sponsor/Executive owns the Business Case.', 'الراعي الرئيسي/Executive مالك Business Case.');
    }
  }
  if (settings.charterRequired === true) {
    for (const field of ['purpose', 'scopeIn', 'scopeOut', 'deliverables']) {
      const v = charter[field];
      if (!(str(v) || (Array.isArray(v) && v.length))) add('charter_missing', 'charter', field, 'project_manager', `Charter ${field} is required.`, `Charter: ${field} مطلوب.`);
    }
    if (primarySponsorId && str(charter.signedBySponsorId) !== primarySponsorId) {
      add('charter_signature', 'charter', 'signedBySponsorId', 'executive_sponsor', 'Primary Sponsor must sign/issue the Charter.', 'الراعي الرئيسي يجب أن يصدر/يوقع Charter.');
    }
    if (pmId && str(charter.delegatedPmId) !== pmId) {
      add('charter_pm_delegation', 'charter', 'delegatedPmId', 'executive_sponsor', 'Charter must delegate the assigned Project Manager.', 'Charter يجب أن يفوض مدير المشروع المعين.');
    }
  }

  const steeringRequired = bool(governance.steeringRequired) || bool(steering.required)
    || requiredBy(settings.steeringRequiredFor, identity);
  if (steeringRequired) {
    if (!str(steering.chairUserId)) add('steering_chair_missing', 'steering', 'chairUserId', 'executive_sponsor', 'Steering Committee needs an actual chair user.', 'اللجنة العليا تحتاج مستخدم رئيس فعليًا.');
    if (settings.secretaryRequiredWhenSteering !== false && !str(steering.secretaryUserId)
        && byRole('steering_secretary').length === 0) {
      add('steering_secretary_missing', 'steering', 'secretaryUserId', 'steering_chair', 'Steering Committee needs an actual secretary user for agenda, attendance and minutes.', 'اللجنة تحتاج مستخدم سكرتير فعليًا للأجندة والحضور والمحضر.');
    }
    if (str(steering.chairUserId) && !members.some((m) => str(m.userId) === str(steering.chairUserId))
        && byRole('steering_chair').every((a) => str(a.userId) !== str(steering.chairUserId))) {
      add('steering_chair_not_seated', 'steering', 'chairUserId', 'executive_sponsor', 'Chair must hold a committee seat or the steering_chair assignment.', 'الرئيس يجب أن يشغل مقعدًا في اللجنة أو إسناد رئيس اللجنة.');
    }
    const interests = new Set(members.map((m) => str(m.interest)));
    for (const interest of ['executive', 'senior_user', 'senior_supplier']) {
      if (!interests.has(interest)) add('steering_interest_missing', 'steering', interest, 'steering_chair', `Steering Committee needs ${interest} interest.`, `اللجنة تحتاج مصلحة ${interest}.`);
    }
    const executives = members.filter((m) => str(m.interest) === 'executive');
    if (executives.length !== 1) add('steering_executive_not_one', 'steering', 'executive', 'steering_chair', 'Exactly one Executive interest sits on the Board.', 'مصلحة Executive واحدة فقط في اللجنة.');
    if (primarySponsorId && executives.length === 1 && str(executives[0]?.userId) !== primarySponsorId) {
      add('steering_executive_mismatch', 'steering', 'executive', 'executive_sponsor', 'Board Executive is the primary Sponsor.', 'Executive في اللجنة هو الراعي الرئيسي.');
    }
    if (members.length < 3) add('steering_too_small', 'steering', 'members', 'steering_chair', 'Steering Committee needs at least three actual members.', 'اللجنة تحتاج ثلاثة أعضاء فعليين على الأقل.');
    // Stored policy governs: a payload cannot lower quorum, weaken the
    // majority rule, change cadence, grant veto or enable deputy voting.
    if (steering.quorumPercent !== undefined
      && num(steering.quorumPercent) !== num(settings.quorumPercent)) {
      add('steering_quorum_policy_mismatch', 'steering', 'quorumPercent', 'admin',
        'Quorum percent comes from stored settings, not the package payload.',
        'نسبة النصاب من الإعدادات المخزنة لا من حمولة الحزمة.');
    }
    if (steering.majorityRule !== undefined
      && str(steering.majorityRule) !== str(settings.majorityRule)) {
      add('steering_majority_policy_mismatch', 'steering', 'majorityRule', 'admin',
        'Majority rule comes from stored settings, not the package payload.',
        'قاعدة الأغلبية من الإعدادات المخزنة لا من حمولة الحزمة.');
    }
    if (steering.meetingCadence !== undefined
      && str(steering.meetingCadence) !== str(settings.meetingCadence)) {
      add('steering_cadence_policy_mismatch', 'steering', 'meetingCadence', 'admin',
        'Meeting cadence comes from stored settings, not the package payload.',
        'وتيرة الاجتماعات من الإعدادات المخزنة لا من حمولة الحزمة.');
    }
    if (steering.deputyMayVote !== undefined
      && bool(steering.deputyMayVote) !== bool(settings.deputyMayVote)) {
      add('steering_deputy_policy_mismatch', 'steering', 'deputyMayVote', 'admin',
        'Deputy voting comes from stored settings, not the package payload.',
        'تصويت البديل من الإعدادات المخزنة لا من حمولة الحزمة.');
    }
    const vetoInterests = strArr(settings.vetoInterests);
    const rolesByUser = new Map<string, string[]>();
    for (const a of assignments) {
      if (!str(a.userId)) continue;
      rolesByUser.set(str(a.userId),
        [...(rolesByUser.get(str(a.userId)) ?? []), str(a.roleCode)]);
    }
    if (str(steering.secretaryUserId)) {
      rolesByUser.set(str(steering.secretaryUserId),
        [...(rolesByUser.get(str(steering.secretaryUserId)) ?? []), 'steering_secretary']);
    }
    const seenUsers = new Set<string>();
    for (const m of members) {
      const uid = str(m.userId);
      if (!uid) add('steering_member_user_missing', 'steering', 'members', 'steering_chair', 'Every committee member is an actual user.', 'كل عضو لجنة مستخدم فعلي.');
      if (uid && seenUsers.has(uid)) add('steering_member_duplicate', 'steering', uid, 'steering_chair', 'Committee member is duplicated.', 'عضو اللجنة مكرر.');
      seenUsers.add(uid);
      if (uid && str(m.deputyUserId) === uid) add('steering_deputy_self', 'steering', uid, 'steering_chair', 'Deputy cannot be the member.', 'البديل لا يكون العضو نفسه.');
      if (str(m.deputyUserId) && settings.delegationLimitsRequired !== false) {
        const d = obj(m.delegation);
        const kinds = Array.isArray(d.kinds) ? d.kinds.map(String) : [];
        if (!kinds.length && !str(d.validTo)) {
          add('steering_delegation_unlimited', 'steering', uid, 'steering_chair', 'Deputy delegation must be limited by decision kinds and/or expiry.', 'تفويض البديل يجب أن يكون محدودًا بأنواع القرار و/أو انتهاء.');
        }
        if (str(d.validTo) && Number.isNaN(Date.parse(str(d.validTo)))) {
          add('steering_delegation_expiry', 'steering', uid, 'steering_chair', 'Delegation expiry must be a valid date.', 'انتهاء التفويض يجب أن يكون تاريخًا صحيحًا.');
        }
      }
      if (uid && uid === pmId && m.voting !== false) {
        add('steering_pm_voting', 'steering', uid, 'executive_sponsor', 'Project Manager presents to the committee and does not vote on their own delivery.', 'مدير المشروع يعرض على اللجنة ولا يصوت على تنفيذه.');
      }
      const heldRoles = uid ? (rolesByUser.get(uid) ?? []) : [];
      const nonVotingRole = heldRoles.find((r) =>
        (NON_VOTING_ROLE_CODES as readonly string[]).includes(r));
      if (uid && nonVotingRole && m.voting !== false) {
        add('steering_non_voting_role_seated_voting', 'steering', uid, 'steering_chair',
          `A ${nonVotingRole} seat does not vote by office (PMO, Admin, secretary, observer and PM never vote).`,
          'مقعد PMO/Admin/السكرتير/المراقب/مدير المشروع لا يصوت بحكم الدور.');
      }
      if (bool(m.veto) && !vetoInterests.includes(str(m.interest))) {
        add('steering_veto_not_authorized', 'steering', uid || str(m.interest), 'admin',
          'Veto belongs only to an interest authorized in stored settings; a payload flag grants nothing.',
          'النقض لمصلحة مخولة في الإعدادات المخزنة فقط؛ علم الحمولة لا يمنح شيئًا.');
      }
      if (str(m.deputyUserId)) {
        const deputyRoles = rolesByUser.get(str(m.deputyUserId)) ?? [];
        if (deputyRoles.some((r) => (NON_VOTING_ROLE_CODES as readonly string[]).includes(r))) {
          add('steering_deputy_non_voting_role', 'steering', str(m.deputyUserId), 'steering_chair',
            'A PMO, Admin, secretary, observer or PM deputy cannot cast a committee vote.',
            'بديل PMO/Admin/سكرتير/مراقب/مدير مشروع لا يدلي بصوت لجنة.');
        }
      }
      if (str(m.validFrom) && str(m.validTo) && str(m.validTo) < str(m.validFrom)) {
        add('steering_member_dates', 'steering', uid, 'steering_chair', 'Member validity end is before its start.', 'نهاية عضوية العضو قبل بدايتها.');
      }
    }
  }
  const conditional: Array<[string, boolean]> = [
    ['pmo', true], ['quality', settings.qualityRequired === true],
    ['finance', settings.financeRequired === true], ['acceptance', settings.acceptanceRequired === true],
    ['senior_user', steeringRequired && settings.seniorUserRequiredWhenSteering === true],
    ['senior_supplier', steeringRequired && settings.seniorSupplierRequiredWhenSteering === true],
    ['assurance', requiredBy(settings.assuranceRequiredFor, identity)],
    ['operations', requiredBy(settings.operationsRequiredFor, identity)],
    ['contractor', bool(identity.externalDelivery) && settings.contractorRequiredWhenExternal === true],
    ['engineer', ['delivery', 'operations', 'program', 'strategic'].includes(str(identity.type))],
  ];
  for (const [code, needed] of conditional) {
    if (needed && byRole(code).length === 0) add('role_assignment_missing', 'assignments', code, code, `Assign an actual ${code} user.`, `عيّن مستخدم ${code} فعليًا.`);
  }
  const assuranceIds = new Set(byRole('assurance').map((a) => str(a.userId)));
  if (pmId && assuranceIds.has(pmId)) add('assurance_not_independent', 'assignments', 'assurance', 'pmo', 'Assurance cannot be the Project Manager.', 'الضمان لا يكون مدير المشروع.');
  for (const a of assignments) {
    const def = roles.get(str(a.roleCode));
    if (!def) { add('role_unknown', 'assignments', str(a.roleCode) || 'roleCode', 'admin', 'Role is not in the addable role catalogue.', 'الدور غير موجود في كتالوج الأدوار القابل للإضافة.'); continue; }
    const actions = Array.isArray(a.actions) ? a.actions.map(String) : def.actions;
    const scopes = Array.isArray(a.scopes) ? a.scopes.map(String) : def.scopes;
    if (actions.some((x) => !def.actions.includes(x))) add('role_action_outside', 'assignments', str(a.roleCode), 'admin', 'Assignment action exceeds the role definition.', 'فعل الإسناد يتجاوز تعريف الدور.');
    if (scopes.some((x) => !def.scopes.includes(x))) add('role_scope_outside', 'assignments', str(a.roleCode), 'admin', 'Assignment scope exceeds the role definition.', 'نطاق الإسناد يتجاوز تعريف الدور.');
    if (str(a.validFrom) && str(a.validTo) && str(a.validTo) < str(a.validFrom)) {
      add('assignment_dates', 'assignments', str(a.roleCode), 'pmo', 'Assignment end is before its start.', 'نهاية الإسناد قبل بدايته.');
    }
  }
  const mode = str(governance.pmoMode) || str(settings.pmoMode) || 'controlling';
  if (!(PMO_MODES as readonly string[]).includes(mode)) add('pmo_mode_unknown', 'governance', 'pmoMode', 'admin', 'Unknown PMO mode.', 'وضع PMO غير معروف.');
  if (mode === 'directive' && settings.directiveAdminActivated !== true) {
    add('directive_not_admin_activated', 'governance', 'pmoMode', 'admin', 'Directive PMO needs explicit Admin activation; Controlling remains effective.', 'PMO Directive يحتاج تفعيل Admin صريحًا؛ يبقى Controlling فعالًا.');
  }
  const tolerances = obj(p.tolerances);
  const projectTol = { ...obj(obj(settings.tolerances).project), ...obj(tolerances.project), ...obj(mandate.projectTolerances) };
  const stageTol = { ...obj(obj(settings.tolerances).stage), ...obj(tolerances.stage) };
  const wpTol = { ...obj(obj(settings.tolerances).workPackage), ...obj(tolerances.workPackage) };
  for (const key of ['costPct', 'scheduleDays', 'benefitShortfallPct']) {
    if (num(stageTol[key]) > num(projectTol[key])) add('stage_tolerance_wider', 'tolerances', `stage.${key}`, 'executive_sponsor', 'Stage Tolerance cannot exceed Project Tolerance.', 'سماح المرحلة لا يتجاوز سماح المشروع.');
    if (num(wpTol[key]) > num(stageTol[key])) add('work_package_tolerance_wider', 'tolerances', `workPackage.${key}`, 'project_manager', 'Work Package tolerance cannot exceed Stage Tolerance.', 'سماح حزمة العمل لا يتجاوز سماح المرحلة.');
  }
  const policyTol = obj(settings.tolerances);
  for (const [level, tol] of [['project', projectTol], ['stage', stageTol],
    ['workPackage', wpTol]] as const) {
    const cap = obj(policyTol[level]);
    for (const key of ['costPct', 'scheduleDays', 'benefitShortfallPct']) {
      if (typeof cap[key] === 'number' && num(tol[key]) > num(cap[key])) {
        add('tolerance_wider_than_policy', 'tolerances', `${level}.${key}`, 'executive_sponsor',
          'Package tolerance cannot widen the stored policy tolerance.',
          'سماح الحزمة لا يوسع سماح السياسة المخزنة.');
      }
    }
  }
  for (const kind of (Array.isArray(settings.traceRequired) ? settings.traceRequired.map(String) : [])) {
    if (!trace.some((t) => str(t.kind) === kind && str(t.ref))) {
      add('trace_missing', 'trace', kind, 'project_manager', `Trace link to ${kind} is required.`, `رابط تتبع إلى ${kind} مطلوب.`);
    }
  }
  if (evidence.length === 0) add('evidence_missing', 'evidence', 'evidence', 'project_manager', 'At least one initiation evidence link is required.', 'دليل تأسيس واحد على الأقل مطلوب.', 'warning');
  for (const e of evidence) {
    if (!str(e.ref) || !str(e.ownerId)) add('evidence_incomplete', 'evidence', str(e.kind) || 'evidence', 'project_manager', 'Evidence needs a reference and owner; AI cannot create or verify it.', 'الدليل يحتاج مرجعًا ومالكًا؛ لا ينشئه أو يتحقق منه AI.');
  }
  const fingerprint = createHash('sha256').update(JSON.stringify(p)).digest('hex');
  return { deficiencies: out, steering_required: steeringRequired,
    business_case_required: businessCaseRequired, primary_sponsor_id: primarySponsorId,
    project_manager_id: pmId, fingerprint };
}

/** Preview only: the authoritative count is the live vote door in the
 * database (plc22_steering_vote), where each voter casts their own vote
 * and the live votes are registered under the named/stored-default quorum
 * policy. The sole quorum/majority/veto verdict for a committee decision
 * is approval_quorum_evaluate on the existing quorum engine (#3528);
 * this pure function is a display preview only, never a gate and never
 * a decision. */
export function steeringDecision(input: Json, settingsRaw: Json): Json {
  const settings = initiationSettings(settingsRaw);
  const members = arr(input.members); const votes = arr(input.votes);
  const now = Date.now();
  const assignmentRoles = new Map<string, string[]>();
  for (const a of arr(input.assignments)) {
    if (!str(a.userId)) continue;
    assignmentRoles.set(str(a.userId),
      [...(assignmentRoles.get(str(a.userId)) ?? []), str(a.roleCode)]);
  }
  const seatNonVoting = (m: Json): boolean => {
    const held = [...(assignmentRoles.get(str(m.userId)) ?? []),
      ...(Array.isArray(m.roleCodes) ? m.roleCodes.map(String) : []),
      str(m.roleCode)].filter(Boolean);
    return held.some((r) => (NON_VOTING_ROLE_CODES as readonly string[]).includes(r));
  };
  const eligible = members.filter((m) => m.voting !== false && str(m.userId)
    && !seatNonVoting(m)
    && (!str(m.validFrom) || Date.parse(str(m.validFrom)) <= now)
    && (!str(m.validTo) || Date.parse(str(m.validTo)) > now));
  const conflicted = new Set(eligible.filter((m) => bool(m.conflictDeclared)).map((m) => str(m.userId)));
  const counted: Json[] = []; const refused: Json[] = [];
  for (const vote of votes) {
    const voter = str(vote.userId); const onBehalf = str(vote.onBehalfOfUserId) || voter;
    const member = eligible.find((m) => str(m.userId) === onBehalf);
    if (!member) { refused.push({ ...vote, reason: 'not_a_voting_member' }); continue; }
    if (conflicted.has(onBehalf)) { refused.push({ ...vote, reason: 'conflict_recused' }); continue; }
    if (voter !== onBehalf && settings.deputyMayVote !== true) {
      refused.push({ ...vote, reason: 'deputy_voting_disabled_by_policy' }); continue;
    }
    if (voter !== onBehalf && str(member.deputyUserId) !== voter) {
      refused.push({ ...vote, reason: 'not_the_named_deputy' }); continue;
    }
    const voterRoles = assignmentRoles.get(voter) ?? [];
    if (voterRoles.some((r) => (NON_VOTING_ROLE_CODES as readonly string[]).includes(r))) {
      refused.push({ ...vote, reason: 'non_voting_role' }); continue;
    }
    if (str(vote.vote) === 'veto'
      && !strArr(settings.vetoInterests).includes(str(member.interest))) {
      refused.push({ ...vote, reason: 'veto_not_authorized_for_interest' }); continue;
    }
    if (voter !== onBehalf) {
      const d = obj(member.delegation);
      const kinds = Array.isArray(d.kinds) ? d.kinds.map(String) : [];
      if (!kinds.length && !str(d.validTo)) { refused.push({ ...vote, reason: 'delegation_unlimited' }); continue; }
      if (kinds.length && str(vote.kind) && !kinds.includes(str(vote.kind))) {
        refused.push({ ...vote, reason: 'delegation_kind_not_covered' }); continue;
      }
      if (str(d.validTo) && Date.parse(str(d.validTo)) <= now) {
        refused.push({ ...vote, reason: 'delegation_expired' }); continue;
      }
    }
    if (counted.some((v) => str(v.onBehalfOfUserId || v.userId) === onBehalf)) {
      refused.push({ ...vote, reason: 'duplicate_vote' }); continue;
    }
    counted.push({ ...vote, onBehalfOfUserId: onBehalf, interest: str(member.interest) });
  }
  const quorumBase = eligible.filter((m) => !conflicted.has(str(m.userId))).length;
  const quorumNeeded = Math.max(1, Math.ceil(quorumBase * num(settings.quorumPercent || 50) / 100));
  const approve = counted.filter((v) => str(v.vote) === 'approve').length;
  const reject = counted.filter((v) => str(v.vote) === 'reject').length;
  const abstain = counted.filter((v) => str(v.vote) === 'abstain').length;
  const vetoInterests = strArr(settings.vetoInterests).length
    ? strArr(settings.vetoInterests) : ['executive'];
  const vetoed = counted.some((v) => str(v.vote) === 'veto' && vetoInterests.includes(str(v.interest)));
  const quorumMet = counted.length >= quorumNeeded;
  const majorityRule = str(settings.majorityRule);
  const eligibleVotes = approve + reject;
  const majorityApproved = majorityRule === 'unanimous_of_eligible_votes'
    ? eligibleVotes > 0 && reject === 0 && approve === quorumBase
    : majorityRule === 'two_thirds_of_quorum_base'
      ? approve * 3 >= quorumBase * 2 && approve > reject
      : majorityRule === 'two_thirds_of_eligible_votes'
        ? eligibleVotes > 0 && approve * 3 >= eligibleVotes * 2 && approve > reject
        : majorityRule === 'simple_majority_of_quorum_base'
          ? approve * 2 > quorumBase
          : approve > reject;
  const majorityRejected = majorityRule === 'unanimous_of_eligible_votes'
    ? reject > 0
    : majorityRule === 'two_thirds_of_quorum_base'
      ? reject * 3 >= quorumBase * 2 && reject > approve
      : majorityRule === 'two_thirds_of_eligible_votes'
        ? eligibleVotes > 0 && reject * 3 >= eligibleVotes * 2 && reject > approve
        : majorityRule === 'simple_majority_of_quorum_base'
          ? reject * 2 > quorumBase
          : reject > approve;
  const decision = !quorumMet ? 'no_quorum' : vetoed ? 'vetoed'
    : majorityApproved ? 'approved' : majorityRejected ? 'rejected' : 'tied_no_decision';
  return { decision, quorum_met: quorumMet, quorum_needed: quorumNeeded, quorum_base: quorumBase,
    quorum_percent: num(settings.quorumPercent), majority_rule: majorityRule,
    veto_interests: vetoInterests, deputy_may_vote: settings.deputyMayVote === true,
    approve, reject, abstain, vetoed, counted, refused, silence_is_approval: false,
    preview_only: true, verdict_source: 'approval_quorum_evaluate',
    live_votes_only: true, minutes_is_decision: false };
}

const AI_FORBIDDEN_PATH = /(^|\.)(status|approval|approvedBy|activatedBy|decision|send|publish|verified|verifiedBy|evidence)(\.|$)/i;
export function validateAiDraft(input: Json, settingsRaw: Json): Json {
  const settings = initiationSettings(settingsRaw); const ai = obj(settings.ai);
  const changes = arr(input.changes); const problems: string[] = [];
  if (ai.enabled !== true) problems.push('ai_disabled');
  if (!changes.length) problems.push('no_changes');
  for (const [i, c] of changes.entries()) {
    if (!str(c.path)) problems.push(`change_${i}_path_missing`);
    if (AI_FORBIDDEN_PATH.test(str(c.path))) problems.push(`change_${i}_forbidden_path`);
    if (ai.requireSources === true && !str(c.source)) problems.push(`change_${i}_source_missing`);
    if (ai.requireConfidence === true && !(typeof c.confidence === 'number' && c.confidence >= 0 && c.confidence <= 1)) {
      problems.push(`change_${i}_confidence_missing`);
    }
    if (!str(c.rationale)) problems.push(`change_${i}_rationale_missing`);
  }
  return { ok: problems.length === 0, problems, draft_only: true,
    can_approve: false, can_send: false, can_activate: false, can_change_evidence: false,
    diff: changes.map((c) => ({ path: str(c.path), before: c.before ?? null, after: c.after ?? null,
      source: str(c.source), confidence: c.confidence ?? null, rationale: str(c.rationale) })) };
}

/** Server-side partial application of an AI Draft: only the draft's own
 * paths change, optionally a reviewed subset. A client-supplied whole
 * payload is never trusted for application. */
export function applyAiDraftChanges(base: Json, changes: unknown,
  selectedPaths?: string[]): Json {
  const next = JSON.parse(JSON.stringify(base ?? {})) as Json;
  const selected = selectedPaths?.length ? new Set(selectedPaths) : null;
  for (const c of arr(changes)) {
    const path = str(c.path);
    if (!path || (selected && !selected.has(path))) continue;
    if (AI_FORBIDDEN_PATH.test(path)) continue;
    const parts = path.split('.');
    let node: Json = next;
    for (const part of parts.slice(0, -1)) {
      if (!node[part] || typeof node[part] !== 'object' || Array.isArray(node[part])) node[part] = {};
      node = node[part] as Json;
    }
    node[parts[parts.length - 1] as string] = c.after ?? null;
  }
  return next;
}
