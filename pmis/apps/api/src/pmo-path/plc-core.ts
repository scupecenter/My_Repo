/**
 * Project Life Cycle (PLC) core rules — vertical slice, carrier #3916.
 *
 * PLC owns exactly two things: the numbered life-cycle template/version and
 * the per-project copy of it (stage + version). It consumes the existing
 * engines and never duplicates them: gate decisions stay on
 * pmo_stage_gate_decide (merged #3871), quorum stays on the merged #3528
 * policy engine, WBS stays in #3873, notifications stay centralised, and
 * the one confirmed transition event is plc-event-contract.ts in this
 * carrier. No second decision calculator, no second workflow editor.
 *
 * This module is the pure rule core the SQL doors enforce again server-side:
 * settings precedence per category, published-template -> draft project
 * copy, preview diff, version freeze with fingerprint at submit, policy
 * snapshot vs current-rights check at decision, separate activation, and
 * one-stage + one-WBS-package assignment validation.
 *
 * Binding rules (Instinct notes, 2026-12-14):
 * - a locked higher constraint is never loosened by a lower value;
 * - two policies in conflict with no declared precedence stop the submit
 *   and show both sources; nothing is chosen silently;
 * - the policy is frozen (snapshot + fingerprint) at submit and governs
 *   the decision, while the decider's right is checked CURRENT at decision
 *   time — a right revoked after submit blocks approval despite the snapshot;
 * - approved is not activated: an approved-but-not-activated project stays
 *   out of execution, the project switcher and the indicators;
 * - AI/Ask is proposal + diff + draft only, and no write outside the
 *   system in the first release.
 */
import { createHash } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[a-z][a-z0-9_]{1,60}$/;

function fail(message: string): never {
  throw new Error(`plc core: ${message}`);
}

/* ------------------------------------------------------------------ */
/* Settings precedence, per category                                   */
/* ------------------------------------------------------------------ */

/** Hierarchy, highest first. A lower level never loosens a locked higher one. */
const PLC_SETTING_LEVELS = [
  'system',
  'organisation',
  'portfolio',
  'project_type',
  'project',
  'stage',
  'wbs_package',
  'record_type',
] as const;
type PlcSettingLevel = (typeof PLC_SETTING_LEVELS)[number];

/**
 * How a category combines levels:
 * - most_specific: the most specific defined value wins (within higher caps);
 * - any_mandatory: mandatory at ANY level is mandatory (OR), optional below
 *   never cancels mandatory above;
 * - narrowest: the tightest cap wins (min of ceilings; absolute and
 *   relative, whichever bites first);
 * - longest: the longest retention wins; a legal hold blocks destruction;
 * - intersection: every level must allow (AND), least privilege by default;
 * - system_only: numbering/identity, no lower override at all;
 * - strictest: the strictest masking wins on every surface.
 */
type PlcPrecedenceMode =
  | 'most_specific'
  | 'any_mandatory'
  | 'narrowest'
  | 'longest'
  | 'intersection'
  | 'system_only'
  | 'strictest';

const PLC_SETTING_CATEGORIES: Record<string, PlcPrecedenceMode> = {
  plc_activation_and_default_template: 'most_specific',
  stage_gate_milestone_mandatory: 'any_mandatory',
  overlap_repeat_skip: 'most_specific',
  fields_and_evidence: 'any_mandatory',
  tolerance_limits: 'narrowest',
  quorum_majority_veto_delegation: 'most_specific',
  raci_responsibility: 'most_specific',
  automation_and_triggers: 'most_specific',
  notifications: 'most_specific',
  retention_and_legal_hold: 'longest',
  permissions_and_scope: 'intersection',
  numbering_and_identity: 'system_only',
  sensitivity_and_masking: 'strictest',
  offline_and_mobile: 'system_only',
  external_and_ai: 'system_only',
};

export interface PlcSettingValue {
  level: PlcSettingLevel;
  /** Source label shown to the user when a conflict stops a submit. */
  source: string;
  value: unknown;
  /** A locked value cannot be loosened by any lower level. */
  locked?: boolean;
  /** Declared precedence rank; equal-rank disagreement is a conflict. */
  precedence?: number;
}

export interface PlcResolvedSetting {
  category: string;
  mode: PlcPrecedenceMode;
  value: unknown;
  source: string;
  level: PlcSettingLevel;
  locked: boolean;
}

export interface PlcSettingConflict {
  category: string;
  /** Both sources and both values; the submit stops, nothing is chosen. */
  sources: { source: string; level: PlcSettingLevel; value: unknown }[];
}

/**
 * Resolve one category across levels. Returns the winning value, or a
 * conflict when two same-precedence policies disagree with no declared
 * precedence between them. A lower attempt to loosen a locked higher
 * constraint is refused with the locking source named.
 */
export function resolvePlcSetting(
  category: string,
  values: PlcSettingValue[],
): PlcResolvedSetting | PlcSettingConflict {
  if (!Object.hasOwn(PLC_SETTING_CATEGORIES, category)) fail(`unknown settings category ${category}`);
  const mode = PLC_SETTING_CATEGORIES[category] as PlcPrecedenceMode;
  if (values.length === 0) fail(`category ${category} has no defined value (safe closed default required)`);
  const rank = (v: PlcSettingValue) => PLC_SETTING_LEVELS.indexOf(v.level);
  const sorted = [...values].sort((a, b) => rank(a) - rank(b));

  // Same declared precedence, different values, no winner: stop, show both.
  const byPrecedence = new Map<number, PlcSettingValue[]>();
  for (const v of sorted) {
    if (v.precedence === undefined) continue;
    const group = byPrecedence.get(v.precedence) ?? [];
    group.push(v);
    byPrecedence.set(v.precedence, group);
  }
  for (const group of byPrecedence.values()) {
    const distinct = new Set(group.map((v) => JSON.stringify(v.value)));
    if (group.length > 1 && distinct.size > 1) {
      return {
        category,
        sources: group.map((v) => ({ source: v.source, level: v.level, value: v.value })),
      };
    }
  }

  const lockedHigher = sorted.find((v) => v.locked);
  const loosens = (candidate: unknown, locked: unknown): boolean => {
    if (typeof candidate === 'number' && typeof locked === 'number') {
      return mode === 'longest' ? candidate < locked : candidate > locked;
    }
    if (typeof candidate === 'boolean' && typeof locked === 'boolean') {
      // A locked switch is locked both ways: locked off cannot be turned
      // on below, and a locked mandatory/allow cannot be turned off below.
      return candidate !== locked;
    }
    return JSON.stringify(candidate) !== JSON.stringify(locked);
  };

  let winner: PlcSettingValue;
  switch (mode) {
    case 'system_only':
      winner = (sorted.find((v) => v.level === 'system') ?? sorted[0]) as PlcSettingValue;
      break;
    case 'any_mandatory': {
      const mandatory = sorted.find((v) => v.value === true);
      winner = (mandatory ?? sorted[sorted.length - 1]) as PlcSettingValue;
      break;
    }
    case 'narrowest': {
      const numeric = sorted.filter((v) => typeof v.value === 'number');
      if (numeric.length === 0) fail(`category ${category} needs numeric caps`);
      winner = numeric.reduce((a, b) => ((b.value as number) < (a.value as number) ? b : a), numeric[0]!);
      break;
    }
    case 'longest': {
      const numeric = sorted.filter((v) => typeof v.value === 'number');
      if (numeric.length === 0) fail(`category ${category} needs numeric retention`);
      winner = numeric.reduce((a, b) => ((b.value as number) > (a.value as number) ? b : a), numeric[0]!);
      break;
    }
    case 'intersection': {
      const denied = sorted.find((v) => v.value === false);
      winner = (denied ?? sorted[sorted.length - 1]) as PlcSettingValue;
      break;
    }
    case 'strictest': {
      const numeric = sorted.filter((v) => typeof v.value === 'number');
      winner = (numeric.length
        ? numeric.reduce((a, b) => ((b.value as number) > (a.value as number) ? b : a), numeric[0]!)
        : sorted[0]) as PlcSettingValue;
      break;
    }
    default:
      winner = sorted[sorted.length - 1] as PlcSettingValue;
  }

  if (
    lockedHigher &&
    winner !== lockedHigher &&
    rank(winner) > rank(lockedHigher) &&
    loosens(winner.value, lockedHigher.value) &&
    mode !== 'any_mandatory' &&
    mode !== 'narrowest' &&
    mode !== 'longest' &&
    mode !== 'intersection'
  ) {
    fail(
      `locked constraint from ${lockedHigher.source} (${lockedHigher.level}) cannot be loosened by ${winner.source} (${winner.level})`,
    );
  }
  return {
    category,
    mode,
    value: winner.value,
    source: winner.source,
    level: winner.level,
    locked: Boolean(winner.locked || lockedHigher),
  };
}

export function isPlcSettingConflict(
  r: PlcResolvedSetting | PlcSettingConflict,
): r is PlcSettingConflict {
  return 'sources' in r;
}

/* ------------------------------------------------------------------ */
/* Template, project copy, preview, freeze                             */
/* ------------------------------------------------------------------ */

export interface PlcStage {
  code: string;
  nameEn: string;
  nameAr: string;
  /** Entry evidence keys, exit evidence keys, gate key, owner role. */
  entryEvidence: string[];
  exitEvidence: string[];
  gateKey: string;
  ownerRole: string;
  mandatory: boolean;
}

/** Default telecom life cycle: 6 stages. Operational go-live and technical
 * acceptance are different milestones; neither substitutes for the other. */
export const PLC_TELECOM_TEMPLATE: PlcStage[] = [
  { code: 'intake_feasibility', nameEn: 'Intake and feasibility', nameAr: 'استقبال وجدوى', entryEvidence: ['demand'], exitEvidence: ['feasibility'], gateKey: 'feasibility_gate', ownerRole: 'pmo', mandatory: true },
  { code: 'initiation_planning', nameEn: 'Initiation and planning', nameAr: 'تأسيس وتخطيط', entryEvidence: ['charter'], exitEvidence: ['plan', 'baseline'], gateKey: 'planning_gate', ownerRole: 'project_manager', mandatory: true },
  { code: 'design_readiness', nameEn: 'Design and readiness', nameAr: 'تصميم وجاهزية', entryEvidence: ['design'], exitEvidence: ['readiness_checklist'], gateKey: 'readiness_gate', ownerRole: 'project_manager', mandatory: true },
  { code: 'execution_integration', nameEn: 'Execution and integration', nameAr: 'تنفيذ وتكامل', entryEvidence: ['readiness_checklist'], exitEvidence: ['integration_report'], gateKey: 'execution_gate', ownerRole: 'delivery_lead', mandatory: true },
  { code: 'test_operate_handover', nameEn: 'Test, operate and handover', nameAr: 'اختبار وتشغيل وتسليم', entryEvidence: ['test_report'], exitEvidence: ['operational_go_live', 'technical_acceptance'], gateKey: 'handover_gate', ownerRole: 'operations_lead', mandatory: true },
  { code: 'closure_benefits', nameEn: 'Closure and benefits follow-up', nameAr: 'إغلاق ومتابعة منافع', entryEvidence: ['closure_report'], exitEvidence: ['benefits_review'], gateKey: 'closure_gate', ownerRole: 'pmo', mandatory: true },
];

export interface PlcTemplate {
  code: string;
  version: number;
  status: 'draft' | 'published' | 'retired';
  stages: PlcStage[];
}

export type PlcProjectState =
  | 'draft'
  | 'submitted'
  | 'approved_not_activated'
  | 'active'
  | 'on_hold'
  | 'closed';

export interface PlcProjectCopy {
  projectId: string;
  templateCode: string;
  /** Frozen template version this copy was created/submitted under. */
  lifecycleVersion: number;
  stages: PlcStage[];
  currentStage: string;
  state: PlcProjectState;
  createdBy: string;
  fingerprint: string;
}

/** SHA-256 stays the technical signature; the user-facing name is the
 * Workspace fingerprint. Renaming the algorithm would weaken protection. */
export function plcFingerprint(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function validateStages(stages: PlcStage[]): void {
  if (!Array.isArray(stages) || stages.length < 1) fail('a life cycle has at least one stage');
  const seen = new Set<string>();
  for (const s of stages) {
    if (!CODE.test(s.code)) fail(`stage code ${s.code} is a stage code`);
    if (seen.has(s.code)) fail(`stage ${s.code} is defined once`);
    seen.add(s.code);
    if (!s.gateKey || !s.ownerRole) fail(`stage ${s.code} has a gate and an owner (no stage without an owner)`);
  }
}

/**
 * Published template -> draft project copy (PLC-T02: a draft template is
 * never selectable for a project). The copy is independent: later template
 * edits never rewrite it.
 */
export function createPlcDraftCopy(input: {
  projectId: string;
  template: PlcTemplate;
  createdBy: string;
}): PlcProjectCopy {
  if (!UUID.test(input.projectId)) fail('projectId is a project id');
  if (!UUID.test(input.createdBy)) fail('createdBy is a user id');
  if (input.template.status !== 'published') {
    fail(`template ${input.template.code} v${input.template.version} is ${input.template.status}; only a published template can be chosen for a project`);
  }
  if (!Number.isInteger(input.template.version) || input.template.version < 1) {
    fail('template version is a positive version number');
  }
  validateStages(input.template.stages);
  const stages = input.template.stages.map((s) => ({ ...s, entryEvidence: [...s.entryEvidence], exitEvidence: [...s.exitEvidence] }));
  return {
    projectId: input.projectId,
    templateCode: input.template.code,
    lifecycleVersion: input.template.version,
    stages,
    currentStage: stages[0]?.code ?? '',
    state: 'draft',
    createdBy: input.createdBy,
    fingerprint: plcFingerprint({ template: input.template.code, version: input.template.version, stages }),
  };
}

/** Preview diff before submit: what the copy changes versus the template. */
export function previewPlcCopy(
  template: PlcTemplate,
  copy: PlcProjectCopy,
): { addedStages: string[]; removedStages: string[]; changedStages: string[]; versionPinned: number } {
  const t = new Map(template.stages.map((s) => [s.code, s]));
  const c = new Map(copy.stages.map((s) => [s.code, s]));
  return {
    addedStages: [...c.keys()].filter((k) => !t.has(k)),
    removedStages: [...t.keys()].filter((k) => !c.has(k)),
    changedStages: [...c.keys()].filter(
      (k) => t.has(k) && JSON.stringify(t.get(k)) !== JSON.stringify(c.get(k)),
    ),
    versionPinned: copy.lifecycleVersion,
  };
}

/** One Site Hub list as defined in Settings > Registers (slice 1): identifiers only, no second engine. */
export interface PlcSiteHubList {
  key: string;
  en: string;
  ar: string;
  register_key?: string;
  field_codes?: string[];
  /** PLC stage code of this project copy (#3916). */
  stage_code?: string;
  /** WBS work package code (#3873). */
  package_code?: string;
}

const SITE_HUB_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;

/**
 * Pin the Site Hub list definition into the project copy at submit/approval: a deep copy frozen with the
 * definition version it came from. Later edits in Settings > Registers never rewrite a pinned project;
 * only a new submit/approval on a newer definition version replaces the pin. A stage identifier must name a
 * stage of this copy, so a list can never bind to another project's stage.
 */
interface PlcSiteHubPin {
  definition_version: number;
  lists: PlcSiteHubList[];
  fingerprint: string;
}

function pinPlcSiteHubLists(input: {
  copy: PlcProjectCopy;
  lists: PlcSiteHubList[];
  definitionVersion: number;
}): PlcSiteHubPin {
  // 0 is the seeded definition never saved by an admin; it pins like any saved version.
  if (!Number.isInteger(input.definitionVersion) || input.definitionVersion < 0) {
    fail('site hub definition version is a version number (0 is the seeded definition)');
  }
  const stages = new Set(input.copy.stages.map((s) => s.code));
  const seen = new Set<string>();
  const lists = input.lists.map((l) => {
    if (!CODE.test(l.key) && l.key !== 'hub') fail(`site hub list key ${l.key} is a list key`);
    if (seen.has(l.key)) fail(`site hub list ${l.key} is defined once`);
    seen.add(l.key);
    if (l.register_key !== undefined && !CODE.test(l.register_key)) fail(`site hub list ${l.key} register_key is a register key`);
    for (const f of l.field_codes ?? []) if (!CODE.test(f)) fail(`site hub list ${l.key} field code ${f} is a field code`);
    if (l.stage_code !== undefined && !stages.has(l.stage_code)) {
      fail(`site hub list ${l.key} stage ${l.stage_code} is not a stage of this project copy v${input.copy.lifecycleVersion}`);
    }
    if (l.package_code !== undefined && !SITE_HUB_ID.test(l.package_code)) fail(`site hub list ${l.key} package_code is a WBS package code`);
    return { ...l, ...(l.field_codes ? { field_codes: [...l.field_codes] } : {}) };
  });
  return {
    definition_version: input.definitionVersion,
    lists,
    fingerprint: plcFingerprint({ definition_version: input.definitionVersion, lists }),
  };
}

export interface PlcSubmitSnapshot {
  projectId: string;
  lifecycleVersion: number;
  fingerprint: string;
  /** Resolved policy frozen at submit; it governs the decision. */
  policy: Record<string, PlcResolvedSetting>;
  /** Site Hub list definition pinned at submit; approval keeps exactly this copy. */
  siteHub?: PlcSiteHubPin;
  submittedBy: string;
  submittedAt: string;
}

/**
 * Submit freezes the copy version, the resolved settings matrix and the
 * decision path. A settings conflict with no declared precedence stops the
 * submit and shows both sources (never a silent choice). Re-submitting the
 * same frozen copy returns the same fingerprint: no duplicate decision.
 */
export function submitPlcCopy(input: {
  copy: PlcProjectCopy;
  settings: { category: string; values: PlcSettingValue[] }[];
  /** The live Site Hub list definition, pinned into this project copy at submit/approval. */
  siteHub?: { lists: PlcSiteHubList[]; definitionVersion: number };
  submittedBy: string;
  submittedAt: string;
}): PlcSubmitSnapshot {
  if (input.copy.state !== 'draft') fail(`only a draft copy can be submitted (state is ${input.copy.state})`);
  if (!UUID.test(input.submittedBy)) fail('submittedBy is a user id');
  if (Number.isNaN(Date.parse(input.submittedAt))) fail('submittedAt is an ISO instant');
  const policyByCategory = new Map<string, PlcResolvedSetting>();
  for (const s of input.settings) {
    const resolved = resolvePlcSetting(s.category, s.values);
    if (isPlcSettingConflict(resolved)) {
      const [a, b] = resolved.sources;
      fail(
        `settings conflict in ${s.category} with no declared precedence: ${a?.source} (${a?.level}) = ${JSON.stringify(a?.value)} vs ${b?.source} (${b?.level}) = ${JSON.stringify(b?.value)}; submit stopped`,
      );
    }
    policyByCategory.set(s.category, resolved);
  }
  const policy: Record<string, PlcResolvedSetting> = Object.fromEntries(policyByCategory);
  const siteHub = input.siteHub
    ? pinPlcSiteHubLists({ copy: input.copy, lists: input.siteHub.lists, definitionVersion: input.siteHub.definitionVersion })
    : undefined;
  return {
    projectId: input.copy.projectId,
    lifecycleVersion: input.copy.lifecycleVersion,
    fingerprint: plcFingerprint({
      copy: input.copy.fingerprint,
      policy: Object.fromEntries(Object.entries(policy).map(([k, v]) => [k, v.value])),
      ...(siteHub ? { siteHub: siteHub.fingerprint } : {}),
    }),
    policy,
    ...(siteHub ? { siteHub } : {}),
    submittedBy: input.submittedBy,
    submittedAt: input.submittedAt,
  };
}

/**
 * Decision guard: the frozen snapshot governs WHAT is decided, but the
 * decider's right is checked current at decision time. The creator never
 * approves their own copy (PLC-T29); a right revoked after submit blocks
 * approval despite the snapshot.
 */
export function assertPlcDecisionAllowed(input: {
  snapshot: PlcSubmitSnapshot;
  copy: PlcProjectCopy;
  deciderId: string;
  /** Current right, read live at decision time, not from the snapshot. */
  deciderCurrentlyAuthorised: boolean;
}): void {
  if (!UUID.test(input.deciderId)) fail('deciderId is a user id');
  if (input.deciderId === input.copy.createdBy || input.deciderId === input.snapshot.submittedBy) {
    fail('the creator/submitter cannot approve their own project copy');
  }
  if (!input.deciderCurrentlyAuthorised) {
    fail('decider right is not current at decision time (revoked after submit blocks approval)');
  }
}

/* ------------------------------------------------------------------ */
/* Separate activation                                                 */
/* ------------------------------------------------------------------ */

export interface PlcActivationReadiness {
  ready: boolean;
  missing: string[];
}

/**
 * Activation is separate from approval. No life-cycle copy, no activation
 * (PLC-T01). An approved-but-not-activated project is excluded from
 * execution, the switcher and the indicators (PLC-T27/T28).
 */
export function plcActivationReadiness(input: {
  copy: PlcProjectCopy | null;
  ownerAssigned: boolean;
  wbsLinked: boolean;
  gateDecisionRecorded: boolean;
}): PlcActivationReadiness {
  const missing: string[] = [];
  if (!input.copy) missing.push('life_cycle_copy');
  else if (input.copy.state !== 'approved_not_activated') missing.push(`state_${input.copy.state}`);
  if (!input.ownerAssigned) missing.push('owner');
  if (!input.wbsLinked) missing.push('wbs_link');
  if (!input.gateDecisionRecorded) missing.push('gate_decision');
  return { ready: missing.length === 0, missing };
}

export function plcVisibleInSwitcher(state: PlcProjectState): boolean {
  return state === 'active' || state === 'on_hold';
}

/* ------------------------------------------------------------------ */
/* Task / milestone assignment: one stage + one WBS package           */
/* ------------------------------------------------------------------ */

export interface PlcAssignment {
  projectId: string;
  stageCode: string;
  wbsPackageId: string;
  kind: 'task' | 'milestone';
  /** Milestones: operational go-live and technical acceptance differ. */
  milestoneKind?: 'operational_go_live' | 'technical_acceptance' | 'other';
}

/**
 * A task or milestone binds to exactly one stage of its own project copy
 * and exactly one WBS package of the same project. A task of another
 * project is refused (PLC-T18). WBS structure itself stays owned by #3873;
 * this is the binding contract only, no parallel tree.
 */
export function validatePlcAssignment(input: {
  copy: PlcProjectCopy;
  assignment: PlcAssignment;
  /** Project that owns the WBS package, read server-side. */
  wbsPackageProjectId: string;
}): PlcAssignment {
  const a = input.assignment;
  if (a.projectId !== input.copy.projectId) fail('assignment belongs to the project copy it is validated against');
  if (input.wbsPackageProjectId !== input.copy.projectId) {
    fail('WBS package belongs to another project; cross-project assignment is refused');
  }
  if (!input.copy.stages.some((s) => s.code === a.stageCode)) {
    fail(`stage ${a.stageCode} is not a stage of this project copy v${input.copy.lifecycleVersion}`);
  }
  if (!UUID.test(a.wbsPackageId)) fail('wbsPackageId is a WBS package id');
  if (a.kind === 'milestone' && !a.milestoneKind) {
    fail('a milestone names its kind (operational go-live is not technical acceptance)');
  }
  return a;
}
