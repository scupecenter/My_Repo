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
