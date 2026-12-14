import { describe, expect, it } from 'vitest';
import { PLC_ASK_DEFAULTS, PLC_ASK_FORBIDDEN, plcApplyPlan, plcAskSettings, plcAskSurface, plcContextProblems, plcInputProblems, plcProposalProblems, plcScopeAllowed } from '../src/ai/plc-draft-ask.rules';

const ctx = { project_id: 'p1', project_state: 'draft', project_type: 'telecom', plc_version_id: 'v1', base_hash: 'h1', stage_id: 's1', wbs_id: 'w1', wbs_stage_id: 's1', draft_revision: 3 };
const proposal = { id: 'a', kind: 'milestone' as const, target_field: 'milestones', before: null, after: { name: 'M' }, reason: 'gap', sources: [{ kind: 'internal' as const, ref: 'rec:1' }], confidence: 0.8, base_hash: 'h1', draft_revision: 3, expires_at: '2999-01-01T00:00:00Z', warnings: [] };

describe('PLC-106..116 Ask during draft creation (off by default)', () => {
  it('defaults off; surface placement per PLC-106/107', () => {
    expect(plcAskSettings(undefined)).toEqual(PLC_ASK_DEFAULTS);
    expect(plcAskSurface(PLC_ASK_DEFAULTS, 'wide_web').visible).toBe(false);
    const on = plcAskSettings({ enabled: true, show_entry: true, excluded_surfaces: ['field'] });
    expect(plcAskSurface(on, 'wide_web')).toEqual({ visible: true, entry: 'header_fixed', panel: 'contextual_side' });
    expect(plcAskSurface(on, 'mobile').panel).toBe('bottom');
    expect(plcAskSurface(on, 'field').visible).toBe(false);
  });
  it('context gaps and WBS/stage mismatch refuse (PLC-108)', () => {
    expect(plcContextProblems(ctx)).toEqual([]);
    expect(plcContextProblems({ ...ctx, base_hash: '' })).toContain('missing:base_hash');
    expect(plcContextProblems({ ...ctx, wbs_stage_id: 's2' })).toContain('wbs_stage_mismatch');
  });
  it('proposal needs sources/freshness/expiry (PLC-109/110); embedded instruction untrusted (PLC-111)', () => {
    expect(plcProposalProblems(proposal, new Date())).toEqual([]);
    expect(plcProposalProblems({ ...proposal, sources: [] }, new Date())).toContain('source_required');
    expect(plcInputProblems({ mode: 'document', extraction: { location: 'p2', confidence: 0.9 }, embedded_instruction: true })).toContain('embedded_instruction_untrusted');
    expect(plcInputProblems({ mode: 'voice', edited_before_send: false })).toContain('must_be_editable_before_send');
  });
  it('scope: membership, tenant, sensitive fields, revocation (PLC-114/115)', () => {
    const scope = { tenant_id: 't', project_id: 'p1', plc_version_id: 'v1', wbs_id: 'w1', sensitive_fields: ['budget'] };
    const user = { tenant_id: 't', member: true, project_ids: ['p1'], plc_version_ids: ['v1'], wbs_ids: ['w1'], sensitive_fields: ['budget'] };
    expect(plcScopeAllowed(scope, user)).toBe(true);
    expect(plcScopeAllowed(scope, { ...user, revoked: true })).toBe(false);
    expect(plcScopeAllowed(scope, { ...user, sensitive_fields: [] })).toBe(false);
  });
  it('partial accept applies accepted only; version change or revoked permission = zero writes (PLC-112/113)', () => {
    const cfg = plcAskSettings({ enabled: true, capabilities: { edit_draft: true } });
    const base = { cfg, proposals: [proposal, { ...proposal, id: 'b' }], ctx, now: new Date(), actor_permissions: ['plc.draft.edit'], acknowledged: true, dependency_ok: { a: true, b: true } };
    expect(plcApplyPlan({ ...base, decisions: [{ proposal_id: 'a', decision: 'accept' }, { proposal_id: 'b', decision: 'reject' }] }).apply).toEqual(['a']);
    const stale = plcApplyPlan({ ...base, ctx: { ...ctx, draft_revision: 4 }, decisions: [{ proposal_id: 'a', decision: 'accept' }] });
    expect(stale.ok).toBe(false); expect(stale.apply).toEqual([]);
    expect(plcApplyPlan({ ...base, actor_permissions: [], decisions: [{ proposal_id: 'a', decision: 'accept' }] }).apply).toEqual([]);
  });
  it('forbidden actions have no door (PLC-116)', () => {
    for (const a of ['submit', 'approve', 'activate', 'publish', 'lock_baseline', 'external_write']) expect(PLC_ASK_FORBIDDEN).toContain(a);
  });
});
