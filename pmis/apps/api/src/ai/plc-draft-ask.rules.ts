/**
 * PLC-106..PLC-116: Ask/AI while creating a project draft.
 * Pure rules only: Ask proposes, a human applies to an internal draft through
 * the draft owner's door. There is no write door here and every capability is
 * off by default (PLC-107/PLC-114). Context is re-validated server-side from
 * identifiers; missing context is declared, never assumed (PLC-108).
 */

export type PlcAskSurface = 'wide_web' | 'mobile' | 'connect' | 'field';
export interface PlcAskSettings {
  enabled: boolean; show_entry: boolean; position: 'header' | 'navigation' | 'floating_restricted';
  panel: 'contextual_side' | 'bottom'; size: 'compact' | 'standard' | 'wide'; shortcut: string | null;
  excluded_surfaces: PlcAskSurface[];
  capabilities: { read: boolean; propose: boolean; edit_draft: boolean; voice: boolean; image: boolean; document: boolean };
}
export const PLC_ASK_DEFAULTS: PlcAskSettings = {
  enabled: false, show_entry: false, position: 'header', panel: 'contextual_side', size: 'standard',
  shortcut: null, excluded_surfaces: [],
  capabilities: { read: false, propose: false, edit_draft: false, voice: false, image: false, document: false },
};
const SURFACES: PlcAskSurface[] = ['wide_web', 'mobile', 'connect', 'field'];
export function plcAskSettings(raw: unknown): PlcAskSettings {
  const r = (raw ?? {}) as Partial<PlcAskSettings>;
  const c = (r.capabilities ?? {}) as Partial<PlcAskSettings['capabilities']>;
  return {
    enabled: r.enabled === true, show_entry: r.show_entry === true,
    position: r.position === 'navigation' || r.position === 'floating_restricted' ? r.position : 'header',
    panel: r.panel === 'bottom' ? 'bottom' : 'contextual_side',
    size: r.size === 'compact' || r.size === 'wide' ? r.size : 'standard',
    shortcut: typeof r.shortcut === 'string' && r.shortcut.length <= 32 ? r.shortcut : null,
    excluded_surfaces: Array.isArray(r.excluded_surfaces) ? r.excluded_surfaces.filter((s): s is PlcAskSurface => SURFACES.includes(s as PlcAskSurface)) : [],
    capabilities: { read: c.read === true, propose: c.propose === true, edit_draft: c.edit_draft === true, voice: c.voice === true, image: c.image === true, document: c.document === true },
  };
}
/** PLC-106: wide web = fixed header entry + contextual panel (never floating
 *  over tables/forms/maps); mobile/Connect/field = restricted entry + bottom panel. */
export function plcAskSurface(cfg: PlcAskSettings, surface: PlcAskSurface): { visible: boolean; entry: string; panel: string } {
  const visible = cfg.enabled && cfg.show_entry && !cfg.excluded_surfaces.includes(surface);
  return surface === 'wide_web'
    ? { visible, entry: 'header_fixed', panel: 'contextual_side' }
    : { visible, entry: 'navigation_restricted', panel: 'bottom' };
}

export interface PlcDraftContext {
  project_id: string; project_state: string; project_type: string; plc_version_id: string;
  base_hash: string; stage_id: string; gate_id?: string | null; wbs_id?: string | null;
  wbs_stage_id?: string | null; draft_revision: number;
}
/** PLC-108: minimum declared context; any gap or stage/WBS inconsistency refuses. */
export function plcContextProblems(ctx: Partial<PlcDraftContext> | null | undefined): string[] {
  if (!ctx) return ['context_missing'];
  const out: string[] = [];
  for (const k of ['project_id', 'project_state', 'project_type', 'plc_version_id', 'base_hash', 'stage_id'] as const)
    if (!ctx[k]) out.push(`missing:${k}`);
  if (typeof ctx.draft_revision !== 'number' || ctx.draft_revision < 0) out.push('missing:draft_revision');
  if (ctx.wbs_id && ctx.wbs_stage_id && ctx.wbs_stage_id !== ctx.stage_id) out.push('wbs_stage_mismatch');
  return out;
}

/** PLC-109: what Ask may propose (proposal only, never a live record). */
export const PLC_PROPOSAL_KINDS = ['template', 'template_alternative', 'stage', 'milestone', 'wbs', 'task', 'sequence', 'owner', 'date', 'risk', 'gap'] as const;
export type PlcProposalKind = (typeof PLC_PROPOSAL_KINDS)[number];
export interface PlcProposalSource { kind: 'internal' | 'external' | 'inference'; ref: string | null; retrieved_at?: string | null; fresh_until?: string | null }
export interface PlcProposal {
  id: string; kind: PlcProposalKind; target_field: string; before: unknown; after: unknown;
  reason: string; sources: PlcProposalSource[]; confidence: number; base_hash: string;
  draft_revision: number; expires_at: string; warnings: string[]; schedule_impact?: string | null;
}
/** PLC-110: every proposal carries before/after, reason, sources, confidence,
 *  warnings, version fingerprint and expiry; inference is labelled as such. */
export function plcProposalProblems(p: PlcProposal, now: Date): string[] {
  const out: string[] = [];
  if (!PLC_PROPOSAL_KINDS.includes(p.kind)) out.push('kind_not_proposable');
  if (!p.target_field || !p.reason || !p.base_hash) out.push('incomplete_proposal');
  if (!p.sources?.length) out.push('source_required');
  for (const s of p.sources ?? []) {
    if (s.kind !== 'inference' && !s.ref) out.push('source_ref_required');
    if (s.kind === 'external' && (!s.retrieved_at || !s.fresh_until)) out.push('external_freshness_required');
  }
  if (!(p.confidence >= 0 && p.confidence <= 1)) out.push('confidence_out_of_range');
  if (!p.expires_at || Date.parse(p.expires_at) <= now.getTime()) out.push('proposal_expired');
  return [...new Set(out)];
}

/** PLC-111: text/voice editable before send; image/document extraction keeps
 *  location + confidence; instructions embedded in a document are untrusted data. */
export function plcInputProblems(input: { mode: 'text' | 'voice' | 'image' | 'document'; edited_before_send?: boolean; extraction?: { location: string; confidence: number } | null; embedded_instruction?: boolean }): string[] {
  const out: string[] = [];
  if ((input.mode === 'text' || input.mode === 'voice') && input.edited_before_send !== true) out.push('must_be_editable_before_send');
  if ((input.mode === 'image' || input.mode === 'document') && (!input.extraction?.location || !(input.extraction.confidence >= 0 && input.extraction.confidence <= 1))) out.push('extraction_location_confidence_required');
  if (input.embedded_instruction) out.push('embedded_instruction_untrusted');
  return out;
}

/** PLC-114: separate permissions; none implies another. */
export const PLC_AI_PERMISSIONS = ['plc.ask.read', 'plc.ask.propose', 'plc.draft.edit', 'plc.approve', 'plc.activate'] as const;
export function plcConnectorPermission(connector: string): string { return `plc.external.${connector}.read`; }

/** PLC-115: tenant/project/version/WBS/sensitive-field scope; membership is a
 *  precondition, the model never sees above the user, revocation invalidates. */
export function plcScopeAllowed(scope: { tenant_id: string; project_id: string; plc_version_id: string; wbs_id?: string | null; sensitive_fields: string[] },
  user: { tenant_id: string; member: boolean; project_ids: string[]; plc_version_ids: string[]; wbs_ids: string[]; sensitive_fields: string[]; revoked?: boolean }): boolean {
  if (user.revoked || !user.member || user.tenant_id !== scope.tenant_id) return false;
  if (!user.project_ids.includes(scope.project_id) || !user.plc_version_ids.includes(scope.plc_version_id)) return false;
  if (scope.wbs_id && !user.wbs_ids.includes(scope.wbs_id)) return false;
  return scope.sensitive_fields.every((f) => user.sensitive_fields.includes(f));
}

/** PLC-116: actions Ask can never perform, in any setting. */
export const PLC_ASK_FORBIDDEN = ['submit', 'approve', 'activate', 'publish', 'lock_baseline', 'create_live_task', 'create_commitment', 'delete', 'grant_permission', 'external_write', 'bypass_gate'] as const;

export interface PlcHunkDecision { proposal_id: string; decision: 'accept' | 'reject' }
/** PLC-112/PLC-113: mandatory Diff, per-hunk accept/reject, partial accept;
 *  re-validate permission, fingerprint, revision and dependencies at apply
 *  time; apply touches an internal draft only, with explicit acknowledgement,
 *  undo and provenance. Any failure = zero writes (no partial apply). */
export function plcApplyPlan(args: {
  cfg: PlcAskSettings; proposals: PlcProposal[]; decisions: PlcHunkDecision[];
  ctx: PlcDraftContext; now: Date; actor_permissions: string[]; acknowledged: boolean;
  dependency_ok: Record<string, boolean>;
}): { ok: boolean; apply: string[]; problems: string[]; undo_required: true; provenance_required: true } {
  const problems: string[] = [];
  if (!args.cfg.enabled || !args.cfg.capabilities.edit_draft) problems.push('capability_off');
  if (!args.actor_permissions.includes('plc.draft.edit')) problems.push('permission_revoked_or_missing');
  if (!args.acknowledged) problems.push('acknowledgement_required');
  problems.push(...plcContextProblems(args.ctx));
  const accepted = args.decisions.filter((d) => d.decision === 'accept').map((d) => d.proposal_id);
  for (const id of accepted) {
    const p = args.proposals.find((x) => x.id === id);
    if (!p) { problems.push(`unknown_proposal:${id}`); continue; }
    problems.push(...plcProposalProblems(p, args.now).map((x) => `${id}:${x}`));
    if (p.base_hash !== args.ctx.base_hash || p.draft_revision !== args.ctx.draft_revision) problems.push(`${id}:version_changed_repreview`);
    if (args.dependency_ok[id] !== true) problems.push(`${id}:dependency_unmet`);
  }
  const ok = problems.length === 0;
  return { ok, apply: ok ? accepted : [], problems: [...new Set(problems)], undo_required: true, provenance_required: true };
}

/**
 * Project-initiation assistant (inside the one Ask, no parallel engine):
 * Ask assists in every initiation topic and inside the project — business
 * case, documents, plans, task, milestone, workflow, WBS, sequence, risk,
 * resource, quality, communications. It reads authorised context only,
 * proposes the correct place, values, attributes, relations, owner, dates,
 * dependencies and evidence as a Draft with Diff/preview and sources, with
 * copied claims separated from inference. Review/edit/approve/reject run
 * under a role+permission matrix; only on approval may the record owner
 * make the official entry — Ask itself never commits, sends, activates or
 * changes evidence. Audit, idempotency and undo-before-approval are rules
 * here; the existing Ask doors execute and audit.
 */
export const INITIATION_TOPICS = [
  'business_case', 'document', 'plan', 'task', 'milestone', 'workflow',
  'wbs', 'sequence', 'risk', 'resource', 'quality', 'communications',
  'finance', 'contracts', 'stakeholder', 'steering_committee',
] as const;
export type InitiationTopic = (typeof INITIATION_TOPICS)[number];
export interface InitiationTopicDef {
  key: InitiationTopic; title_en: string; title_ar: string;
  /** The record owner whose door alone makes the official entry. */
  owner_module: string;
  /** Attributes a proposal for this topic must carry. */
  required_attributes: string[];
}
export const INITIATION_TOPIC_DEFS: InitiationTopicDef[] = [
  { key: 'business_case', title_en: 'Business case', title_ar: 'حالة العمل', owner_module: 'pmo.business_case', required_attributes: ['justification', 'benefit', 'cost'] },
  { key: 'document', title_en: 'Documents', title_ar: 'الوثائق', owner_module: 'documents', required_attributes: ['title', 'kind'] },
  { key: 'plan', title_en: 'Plans', title_ar: 'الخطط', owner_module: 'planning', required_attributes: ['title', 'horizon'] },
  { key: 'task', title_en: 'Task', title_ar: 'المهمة', owner_module: 'tasks', required_attributes: ['title'] },
  { key: 'milestone', title_en: 'Milestone', title_ar: 'المعلم', owner_module: 'planning.milestones', required_attributes: ['title', 'due_date'] },
  { key: 'workflow', title_en: 'Workflow', title_ar: 'سير العمل', owner_module: 'workflow', required_attributes: ['title', 'steps'] },
  { key: 'wbs', title_en: 'WBS', title_ar: 'هيكل تقسيم العمل', owner_module: 'planning.wbs', required_attributes: ['title', 'parent_ref'] },
  { key: 'sequence', title_en: 'Sequence', title_ar: 'التسلسل', owner_module: 'planning.sequence', required_attributes: ['predecessor_ref', 'successor_ref', 'relation_type'] },
  { key: 'risk', title_en: 'Risk', title_ar: 'المخاطر', owner_module: 'risk', required_attributes: ['title', 'probability', 'impact'] },
  { key: 'resource', title_en: 'Resource', title_ar: 'الموارد', owner_module: 'resources', required_attributes: ['kind', 'quantity'] },
  { key: 'quality', title_en: 'Quality', title_ar: 'الجودة', owner_module: 'quality', required_attributes: ['criterion', 'method'] },
  { key: 'communications', title_en: 'Communications', title_ar: 'الاتصالات', owner_module: 'communications', required_attributes: ['audience', 'channel', 'cadence'] },
  { key: 'finance', title_en: 'Finance', title_ar: 'المالية', owner_module: 'finance', required_attributes: ['amount', 'currency', 'basis'] },
  { key: 'contracts', title_en: 'Contracts', title_ar: 'العقود', owner_module: 'contracts', required_attributes: ['counterparty', 'kind', 'value'] },
  { key: 'stakeholder', title_en: 'Stakeholders', title_ar: 'أصحاب المصلحة', owner_module: 'communications.stakeholders', required_attributes: ['name', 'group', 'influence', 'interest'] },
  { key: 'steering_committee', title_en: 'Steering committee', title_ar: 'لجنة التوجيه', owner_module: 'pmo.steering_committee', required_attributes: ['chair', 'members', 'cadence'] },
];
export const initiationTopicDef = (key: string): InitiationTopicDef | undefined =>
  INITIATION_TOPIC_DEFS.find((t) => t.key === key);

export interface InitiationAskSettings {
  enabled: boolean;
  topics_enabled: InitiationTopic[];
  require_evidence: boolean;
  require_diff_preview: boolean;
  separate_copied_inferred: boolean;
  review_required: boolean;
  /** Roles that may approve (server-derived actor roles are checked). */
  approver_roles: string[];
  reviewer_roles: string[];
  idempotency_required: boolean;
  undo_before_approval: boolean;
  audit_enabled: boolean;
  max_proposals: number;
}
export const INITIATION_ASK_DEFAULTS: InitiationAskSettings = {
  enabled: false, topics_enabled: [], require_evidence: true,
  require_diff_preview: true, separate_copied_inferred: true,
  review_required: true, approver_roles: ['pmo'], reviewer_roles: ['pmo'],
  idempotency_required: true, undo_before_approval: true, audit_enabled: true,
  max_proposals: 50,
};
export function initiationAskSettings(raw: unknown): InitiationAskSettings {
  const r = (raw ?? {}) as Partial<InitiationAskSettings>;
  const roles = (v: unknown, dflt: string[]) => Array.isArray(v) && v.length
    ? v.filter((x): x is string => typeof x === 'string' && x.length <= 60) : dflt;
  return {
    enabled: r.enabled === true,
    topics_enabled: Array.isArray(r.topics_enabled)
      ? r.topics_enabled.filter((t): t is InitiationTopic => INITIATION_TOPICS.includes(t as InitiationTopic)) : [],
    require_evidence: r.require_evidence !== false,
    require_diff_preview: r.require_diff_preview !== false,
    separate_copied_inferred: r.separate_copied_inferred !== false,
    review_required: r.review_required !== false,
    approver_roles: roles(r.approver_roles, INITIATION_ASK_DEFAULTS.approver_roles),
    reviewer_roles: roles(r.reviewer_roles, INITIATION_ASK_DEFAULTS.reviewer_roles),
    idempotency_required: r.idempotency_required !== false,
    undo_before_approval: r.undo_before_approval !== false,
    audit_enabled: r.audit_enabled !== false,
    max_proposals: typeof r.max_proposals === 'number' && Number.isFinite(r.max_proposals)
      ? Math.min(500, Math.max(1, Math.trunc(r.max_proposals))) : INITIATION_ASK_DEFAULTS.max_proposals,
  };
}

/** Role + permission matrix: no action implies another. Permissions are the
 *  server-derived grants of the caller (dashboard view/create/edit/approve);
 *  roles are the server-derived dashboard roles. */
export const INITIATION_ROLE_MATRIX = {
  propose: { roles: ['pmo', 'cw', 'te'], permission: 'dashboard.create' },
  review: { roles: [] as string[], permission: 'dashboard.edit' },
  edit: { roles: ['pmo', 'cw', 'te'], permission: 'dashboard.edit' },
  approve: { roles: [] as string[], permission: 'dashboard.approve' },
  reject: { roles: [] as string[], permission: 'dashboard.approve' },
  undo: { roles: ['pmo', 'cw', 'te'], permission: 'dashboard.edit' },
} as const;
export type InitiationAction = keyof typeof INITIATION_ROLE_MATRIX;
/** What Ask can never do itself, in any setting, before an authorised human. */
export const INITIATION_ASK_FORBIDDEN = [
  'commit', 'send', 'activate', 'change_evidence', 'approve_own_proposal',
  'official_entry_without_approval', 'external_write', 'grant_permission',
] as const;

export type InitiationProposalStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'undone';
export interface InitiationClaim {
  text: string;
  /** copied = carried verbatim from a source; inferred = Ask's inference. */
  origin: 'copied' | 'inferred';
  source_ref?: string | null;
}
export interface InitiationProposal {
  id: string;
  topic: InitiationTopic;
  /** Correct place: the topic's owner module, plus record/parent refs. */
  place: { owner_module: string; record_ref?: string | null; parent_ref?: string | null };
  attributes: Record<string, unknown>;
  relations: Array<{ kind: string; ref: string }>;
  owner_ref?: string | null;
  dates?: { start?: string | null; due?: string | null };
  dependencies: string[];
  evidence: Array<{ ref: string; kind: string }>;
  claims: InitiationClaim[];
  diff: Array<{ field: string; from: unknown; to: unknown; source: string; confidence: number }>;
  sources: PlcProposalSource[];
  confidence: number;
  base_hash: string;
  expires_at: string;
  idempotency_key: string;
  status: InitiationProposalStatus;
  /** Draft creator; the creator can never approve their own draft. */
  created_by?: string | null;
}

/** A proposal is a Draft only; every gap is named, nothing assumed. */
export function initiationProposalProblems(
  cfg: InitiationAskSettings, p: InitiationProposal, now: Date,
): string[] {
  const out: string[] = [];
  if (!cfg.enabled) out.push('initiation_assistant_disabled');
  const def = initiationTopicDef(p.topic);
  if (!def) out.push('unknown_topic');
  else {
    if (!cfg.topics_enabled.includes(def.key)) out.push('topic_not_enabled');
    if (p.place?.owner_module !== def.owner_module) out.push('wrong_place_owner_module');
    for (const a of def.required_attributes) {
      const v = p.attributes?.[a];
      if (v === undefined || v === null || v === '') out.push(`attribute_required:${a}`);
    }
  }
  if (!p.owner_ref?.trim()) out.push('owner_required');
  const start = p.dates?.start ? Date.parse(p.dates.start) : NaN;
  const due = p.dates?.due ? Date.parse(p.dates.due) : NaN;
  if (p.dates?.start && Number.isNaN(start)) out.push('start_date_invalid');
  if (p.dates?.due && Number.isNaN(due)) out.push('due_date_invalid');
  if (!Number.isNaN(start) && !Number.isNaN(due) && due < start) out.push('due_before_start');
  if ((p.dependencies ?? []).includes(p.id)) out.push('dependency_on_self');
  const dupCheck = (xs: string[], code: string) => {
    const seen = new Set<string>();
    for (const x of xs) { if (seen.has(x)) out.push(`${code}:${x}`); seen.add(x); }
  };
  dupCheck((p.relations ?? []).map((r) => `${r.kind}:${r.ref}`), 'relation_duplicate');
  dupCheck(p.dependencies ?? [], 'dependency_duplicate');
  dupCheck((p.diff ?? []).map((d) => d.field), 'diff_field_duplicate');
  for (const r of p.relations ?? []) if (!r.kind?.trim() || !r.ref?.trim()) out.push('relation_ref_required');
  if (!p.dates?.start && !p.dates?.due) out.push('dates_required');
  if (cfg.require_evidence && !(p.evidence ?? []).some((e) => e.ref?.trim())) out.push('evidence_required');
  if (cfg.require_diff_preview && !(p.diff ?? []).length) out.push('diff_preview_required');
  for (const d of p.diff ?? []) {
    if (!d.field || !d.source?.trim()) out.push('diff_source_required');
    if (!(d.confidence >= 0 && d.confidence <= 1)) out.push('diff_confidence_out_of_range');
  }
  if (cfg.separate_copied_inferred) {
    for (const c of p.claims ?? []) {
      if (c.origin === 'copied' && !c.source_ref?.trim()) out.push('copied_claim_source_required');
      if (c.origin !== 'copied' && c.origin !== 'inferred') out.push('claim_origin_required');
    }
  }
  if (!(p.sources ?? []).length) out.push('source_required');
  for (const s of p.sources ?? []) {
    if (s.kind !== 'inference' && !s.ref) out.push('source_ref_required');
    if (s.kind === 'external' && (!s.retrieved_at || !s.fresh_until)) out.push('external_freshness_required');
  }
  if (!(p.confidence >= 0 && p.confidence <= 1)) out.push('confidence_out_of_range');
  if (!p.base_hash?.trim()) out.push('base_hash_required');
  if (!p.expires_at || Date.parse(p.expires_at) <= now.getTime()) out.push('proposal_expired');
  if (cfg.idempotency_required && !p.idempotency_key?.trim()) out.push('idempotency_key_required');
  if (p.status !== 'draft' && p.status !== 'in_review') out.push('proposal_not_draft');
  return [...new Set(out)];
}

export interface InitiationDecision {
  ok: boolean;
  duplicate: boolean;
  next_status: InitiationProposalStatus;
  /** Only on approval: the official entry is made by the record owner. */
  official_entry: { via: 'record_owner'; owner_module: string; proposal_id: string } | null;
  problems: string[];
  audit_event: { action: string; proposal_id: string; topic: string; from: string; to: string } | null;
}

/**
 * Review/edit/approve/reject/undo under the matrix. Approval is the only
 * door to an official entry and it belongs to the record owner; a repeated
 * idempotency key is a duplicate, never a second entry. Undo exists only
 * before approval. Any problem = no transition.
 */
export function initiationReviewDecision(args: {
  cfg: InitiationAskSettings;
  proposal: InitiationProposal;
  action: InitiationAction;
  actor_roles: string[];
  actor_permissions: string[];
  seen_idempotency_keys?: string[];
  actor_id?: string;
  now: Date;
}): InitiationDecision {
  const { cfg, proposal: p, action } = args;
  const problems: string[] = [];
  const matrix = INITIATION_ROLE_MATRIX[action];
  const roles = action === 'approve' || action === 'reject' ? cfg.approver_roles
    : action === 'review' ? cfg.reviewer_roles : [...matrix.roles];
  if (!args.actor_permissions.includes(matrix.permission)) problems.push(`permission_required:${matrix.permission}`);
  if (roles.length && !roles.some((r) => args.actor_roles.includes(r))) problems.push('role_not_authorised');
  const duplicate = cfg.idempotency_required
    && (args.seen_idempotency_keys ?? []).includes(p.idempotency_key);
  let next: InitiationProposalStatus = p.status;
  if (action === 'propose') {
    problems.push(...initiationProposalProblems(cfg, { ...p, status: 'draft' }, args.now));
    next = 'draft';
  } else if (action === 'review') {
    if (!p.created_by?.trim()) problems.push('creator_required');
    if (args.actor_id && p.created_by && args.actor_id === p.created_by) problems.push('creator_cannot_review_own_draft');
    if (p.status !== 'draft') problems.push('review_requires_draft');
    next = 'in_review';
  } else if (action === 'edit') {
    if (p.status !== 'draft' && p.status !== 'in_review') problems.push('edit_requires_draft_or_review');
    problems.push(...initiationProposalProblems(cfg, { ...p, status: 'draft' }, args.now));
    next = 'draft';
  } else if (action === 'approve') {
    if (!p.created_by?.trim()) problems.push('creator_required');
    if (args.actor_id && p.created_by && args.actor_id === p.created_by) problems.push('creator_cannot_approve_own_draft');
    if (cfg.review_required && p.status !== 'in_review') problems.push('approve_requires_review');
    if (!cfg.review_required && p.status !== 'draft' && p.status !== 'in_review') problems.push('approve_requires_draft_or_review');
    problems.push(...initiationProposalProblems(cfg, { ...p, status: 'in_review' }, args.now)
      .filter((x) => x !== 'proposal_not_draft'));
    next = 'approved';
  } else if (action === 'reject') {
    if (p.status !== 'draft' && p.status !== 'in_review') problems.push('reject_requires_draft_or_review');
    next = 'rejected';
  } else if (action === 'undo') {
    if (!cfg.undo_before_approval) problems.push('undo_disabled');
    if (p.status === 'approved') problems.push('undo_after_approval_forbidden');
    else if (p.status !== 'draft' && p.status !== 'in_review') problems.push('undo_requires_draft_or_review');
    next = 'undone';
  }
  const ok = problems.length === 0;
  return {
    ok, duplicate: ok && duplicate,
    next_status: ok ? next : p.status,
    official_entry: ok && action === 'approve' && !duplicate
      ? { via: 'record_owner', owner_module: p.place.owner_module, proposal_id: p.id } : null,
    problems: [...new Set(problems)],
    audit_event: cfg.audit_enabled
      ? { action: `initiation_${action}`, proposal_id: p.id, topic: p.topic, from: p.status, to: ok ? next : p.status }
      : null,
  };
}
