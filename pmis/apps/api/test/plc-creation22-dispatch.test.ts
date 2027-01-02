import { describe, expect, it } from 'vitest';
import { PLC22_OPS, runPlc22 } from '../src/pmo-path/plc-creation22/creation22.dispatch';

/** Acceptance: PLC-041..PLC-062 decisions, one typed operation per item. */
function fakeStore(seed: Array<Record<string, unknown>> = []) {
  const records = [...seed];
  let n = 0;
  return {
    records,
    require: () => undefined,
    listRecords: async (item: string, kind?: string | null, status?: string | null) =>
      records.filter((r) => r.item_code === item && (!kind || r.kind === kind) && (!status || r.status === status)),
    getRecord: async (id: string) => {
      const r = records.find((x) => x.id === id);
      if (!r) throw new Error('not found');
      return r;
    },
    saveRecord: async (input: Record<string, unknown>) => {
      const r = { id: `rec-${++n}`, item_code: input.item, kind: input.kind, status: input.status ?? 'open',
        title: input.title ?? '', payload: input.payload ?? {}, links: input.links ?? [],
        owner_id: 'user-1', version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      records.push(r);
      return r;
    },
    notify: async () => ({}),
    tick: async () => ({}),
  };
}
const ctx = { auth: {}, scope: { user_id: 'user-1', roles: [], regions: null, is_admin: false },
  grants: ['deliverables.view', 'deliverables.edit', 'approvals.approve', 'admin.settings.administer'] } as never;
const settings = { autoApproveDefault: false, intakeGateMandatory: true,
  draftExcludedFromExecution: true, lockedHigherCannotRelax: true,
  dangerousCapabilitiesDefaultOn: false, sensitiveMaskByDefault: true };
const run = (op: string, body: Record<string, unknown>, seed: Array<Record<string, unknown>> = []) =>
  runPlc22(fakeStore(seed) as never, ctx, op, body, settings) as Promise<Record<string, unknown>>;

describe('plc creation22 slice', () => {
  it('covers exactly PLC-041..PLC-062, one operation each', () => {
    expect(PLC22_OPS.map((o) => o.item)).toEqual(
      Array.from({ length: 22 }, (_, i) => `PLC-${String(41 + i).padStart(3, '0')}`));
  });
  it('PLC-041 accepted request resumes the same draft, never duplicates', async () => {
    const opened = await run('draft-open', { requestId: 'req-1', idempotencyKey: 'k1', title: 'Site A' });
    expect(opened.decision).toBe('draft_opened');
    const resumed = await run('draft-open', { requestId: 'req-1', idempotencyKey: 'k1', existingDraftId: 'draft-9' });
    expect(resumed.decision).toBe('resumed_same_draft');
    expect(resumed.draftId).toBe('draft-9');
    expect(resumed.resubmissionCreatesDuplicate).toBe(false);
    expect((await run('draft-open', { requestId: 'req-2' })).decision).toBe('blocked_missing');
  });
  it('PLC-042 visible steps, dates/budget only when required', async () => {
    const r = await run('creation-steps', { completedSteps: 'identity,lifecycle', budgetRequired: true });
    expect(r.steps).toContain('dates-budget');
    expect(r.remaining).toEqual(['scope-wbs', 'responsibilities', 'dates-budget', 'review-submit']);
    const noBudget = await run('creation-steps', { completedSteps: 'identity,lifecycle,scope-wbs,responsibilities,review-submit' });
    expect(noBudget.decision).toBe('ready_to_submit');
  });
  it('PLC-043 draft excluded from execution surfaces, server checked', async () => {
    expect((await run('draft-visibility', { state: 'draft', surface: 'project-switcher' })).decision)
      .toBe('excluded_from_surface');
    expect((await run('draft-visibility', { state: 'draft', surface: 'my-drafts' })).decision).toBe('visible');
    expect((await run('draft-visibility', { state: 'active', surface: 'execution' })).decision).toBe('visible');
  });
  it('PLC-044 staged fields by stage and policy', async () => {
    expect((await run('staged-fields', { stage: 'identity', provided: 'identity' })).decision).toBe('stage_complete');
    const blocked = await run('staged-fields', { stage: 'submit', provided: 'identity,owner', policyRequires: 'contract,sequence' });
    expect(blocked.decision).toBe('blocked_missing_fields');
    expect(blocked.missing).toEqual(expect.arrayContaining(['scope', 'contract', 'sequence']));
  });
  it('PLC-045 intake gate cannot be bypassed; acceptance is not approval', async () => {
    expect((await run('intake-gate', { channel: 'manual', intakeGateMandatory: true, intakeDecision: 'none' })).decision)
      .toBe('refused_intake_gate');
    expect((await run('intake-gate', { channel: 'request', intakeGateMandatory: true, intakeDecision: 'accepted', claimsApproved: true })).decision)
      .toBe('refused_acceptance_is_not_approval');
    expect((await run('intake-gate', { channel: 'request', intakeGateMandatory: true, intakeDecision: 'accepted' })).decision)
      .toBe('intake_satisfied');
  });
  it('PLC-046 submit freezes with fingerprint; creator cannot approve; no auto-approval', async () => {
    const base = { project: 'P1', plcVersion: 'v3', matrixVersion: 'm2', decisionPath: 'pmo-board', pinnedPolicy: 'pol-7', creator: 'u1' };
    const ok = await run('submit-freeze', base);
    expect(ok.decision).toBe('submitted_frozen');
    expect(String(ok.fingerprint)).toHaveLength(64);
    expect((await run('submit-freeze', { ...base, approver: 'u1' })).decision).toBe('refused_creator_cannot_approve');
    expect((await run('submit-freeze', { ...base, autoApprove: true })).decision).toBe('refused_no_default_auto_approval');
    expect((await run('submit-freeze', { project: 'P1' })).decision).toBe('blocked_missing_freeze_parts');
  });
  it('PLC-047 approval and activation separate, readiness list gates activation', async () => {
    const blocked = await run('activation-readiness', { approved: true, owner: 'o1' });
    expect(blocked.decision).toBe('approved_inactive_outside_execution');
    expect(blocked.missing).toEqual(expect.arrayContaining(['members', 'dates', 'budget-or-exemption']));
    expect((await run('activation-readiness', { approved: true, owner: 'o1', members: 'a,b', datesReady: true, exemptionReason: 'no budget line' })).decision)
      .toBe('ready_to_activate');
  });
  it('PLC-048 nine states, transitions only by decision and reason', async () => {
    expect((await run('state-transition', { from: 'draft', to: 'active', decision: 'd1', reason: 'go' })).decision)
      .toBe('refused_transition');
    expect((await run('state-transition', { from: 'draft', to: 'review' })).decision)
      .toBe('blocked_missing_decision_or_reason');
    const ok = await run('state-transition', { from: 'review', to: 'approved-inactive', decision: 'd2', reason: 'board approved' });
    expect(ok.decision).toBe('transition_recorded');
    expect((ok.states as string[]).length).toBe(9);
  });
  it('PLC-049 suspend/cancel/reopen carry impact, history never deleted', async () => {
    const r = await run('suspend-cancel-reopen', { action: 'suspend', decision: 'd3', reason: 'funding pause', openTasks: 4, openGates: 1, contracts: 2 });
    expect(r.decision).toBe('suspend_recorded_with_impact');
    expect((r.impact as Record<string, unknown>).tasks).toBe(4);
    expect((await run('suspend-cancel-reopen', { action: 'cancel', decision: 'd4', reason: 'x', deleteHistory: true })).decision)
      .toBe('refused_history_never_deleted');
  });
  it('PLC-050 eight levels, most specific wins within locks', async () => {
    const r = await run('settings-hierarchy', { setting: 'gate.mandatory', levels: 'system=true\nproject=false\nstage=true' });
    expect((r.levels as string[]).length).toBe(8);
    expect((r.effective as Record<string, unknown>).level).toBe('stage');
    const locked = await run('settings-hierarchy', { setting: 'gate.mandatory', levels: 'system=true\nproject=false', lockedLevels: 'system' });
    expect((locked.effective as Record<string, unknown>).value).toBe('true');
  });
  it('PLC-051 setting definition completeness, lock and range', async () => {
    const base = { setting: 'tolerance.days', defaultValue: '5', effectiveFrom: '2026-12-14', changeOwner: 'pmo', version: 2, changeReason: 'policy' };
    expect((await run('setting-definition', base)).decision).toBe('definition_saved');
    expect((await run('setting-definition', { setting: 'x' })).decision).toBe('blocked_incomplete_definition');
    expect((await run('setting-definition', { ...base, lockedByHigher: true, overrideValue: '9' })).decision)
      .toBe('refused_locked_by_higher');
    expect((await run('setting-definition', { ...base, overrideValue: '99', max: 10 })).decision)
      .toBe('refused_out_of_range');
  });
  it('PLC-052 effective setting shows chain; conflict blocks', async () => {
    const r = await run('effective-setting', { setting: 'x', chain: 'system=1\nproject=2', approved: true });
    expect(r.decision).toBe('effective_shown');
    expect((r.effective as Record<string, unknown>).value).toBe('2');
    expect((await run('effective-setting', { setting: 'x', chain: 'system=1', conflictSources: 'a,b' })).decision)
      .toBe('blocked_precedence_conflict');
  });
  it('PLC-053 all setting categories present', async () => {
    const r = await run('settings-categories', { category: 'tolerance-limits', configured: true });
    expect(r.decision).toBe('category_configured');
    expect((r.categories as string[]).length).toBe(10);
  });
  it('PLC-054 change preview: explicit choice only, never retroactive', async () => {
    expect((await run('setting-change-preview', { setting: 'x', diffSummary: 'd', choice: 'silent-third' })).decision)
      .toBe('refused_no_silent_third_choice');
    expect((await run('setting-change-preview', { setting: 'x', diffSummary: 'd', choice: 'new-only', retroactive: true })).decision)
      .toBe('refused_no_retroactive_effect');
    const ok = await run('setting-change-preview', { setting: 'x', affectedProjects: 'P1,P2', diffSummary: 'd', choice: 'approved-migration' });
    expect(ok.decision).toBe('preview_ready_approved_migration');
    expect(ok.affectedProjects).toEqual(['P1', 'P2']);
  });
  it('PLC-055 locked higher never relaxed; approved project needs migration', async () => {
    expect((await run('locked-constraint', { lowerLevel: 'stage', attemptedRelax: true })).decision)
      .toBe('refused_locked_higher_cannot_be_relaxed');
    expect((await run('locked-constraint', { approvedProject: true, higherChangeLater: true })).decision)
      .toBe('approved_project_unchanged_without_migration');
    expect((await run('locked-constraint', { approvedProject: true, higherChangeLater: true, approvedMigration: true })).decision)
      .toBe('constraint_respected');
  });
  it('PLC-056 old decision judged by pinned policy, validity separate', async () => {
    const r = await run('effective-dated-policy', { decisionAt: '2026-11-01', pinnedPolicyVersion: 'v2', currentPolicyVersion: 'v3', decisionStillValid: true });
    expect(r.governingPolicy).toBe('v2');
    expect(r.versionChangedSince).toBe(true);
    expect(r.currentValidity).toBe('still_valid');
  });
  it('PLC-057 safe closed defaults, admin needs no code', async () => {
    expect((await run('safe-defaults', { capability: 'auto-approve', dangerous: true, defaultOn: true })).decision)
      .toBe('refused_dangerous_never_default_on');
    expect((await run('safe-defaults', { capability: 'x', needsCode: true })).decision)
      .toBe('refused_admin_needs_no_code');
    expect((await run('safe-defaults', { capability: 'x' })).decision).toBe('safe_closed_default');
  });
  it('PLC-058 field definition completeness by type', async () => {
    const base = { scopeKind: 'stage', fieldName: 'budget', fieldType: 'money', labelAr: 'الميزانية', labelEn: 'Budget', sensitivity: 'financial' };
    expect((await run('field-definition', base)).decision).toBe('blocked_incomplete_field');
    expect((await run('field-definition', { ...base, currency: 'LYD' })).decision).toBe('field_definition_saved');
  });
  it('PLC-059 conditional requirement with reason and consistency checks', async () => {
    expect((await run('requirement-validate', { requirementKind: 'conditional', conditionMet: true, reasonShown: true, valuePresent: false, dependenciesReady: true })).decision)
      .toBe('validation_failed');
    const bad = await run('requirement-validate', { requirementKind: 'always', valuePresent: true, startDate: '2026-12-10', endDate: '2026-12-01', budget: 120, budgetCap: 100, dependenciesReady: true });
    expect(bad.problems).toEqual(expect.arrayContaining(['end_before_start', 'budget_over_cap']));
    expect((await run('requirement-validate', { requirementKind: 'optional', dependenciesReady: true })).decision)
      .toBe('validation_passed');
  });
  it('PLC-060 expired or stale evidence never accepted', async () => {
    const base = { evidenceKind: 'document', owner: 'o1', evidenceDate: '2026-12-01', version: 'v1', verified: true };
    expect((await run('evidence-register', base)).decision).toBe('evidence_accepted');
    expect((await run('evidence-register', { ...base, expiresAt: '2020-01-01' })).decision)
      .toBe('evidence_expired_not_accepted');
    expect((await run('evidence-register', { ...base, evidenceDate: '2020-01-01', maxAgeDays: 365 })).decision)
      .toBe('evidence_stale_not_accepted');
    expect((await run('evidence-register', { ...base, verified: false })).decision)
      .toBe('evidence_pending_verification');
  });
  it('PLC-061 one deficiency list with links and owners', async () => {
    const r = await run('deficiency-list', { missingFields: 'owner:pm\nscope:pm', missingEvidence: 'survey:field', readinessGaps: 'budget:pmo' });
    expect(r.decision).toBe('deficiencies_open');
    const defs = r.deficiencies as Array<Record<string, unknown>>;
    expect(defs.length).toBe(4);
    expect(defs[0]!.owner).toBe('pm');
    expect(String(defs[0]!.link)).toContain('/pmo/plc-creation');
    expect((await run('deficiency-list', {})).decision).toBe('no_deficiencies');
  });
  it('PLC-062 sensitive fields masked without permission on every surface', async () => {
    const masked = await run('sensitive-mask', { fieldName: 'budget', value: '5000', classification: 'financial', surface: 'ai', callerPermitted: false });
    expect(masked.decision).toBe('masked_for_surface');
    expect(masked.displayValue).toBe('•••');
    const shown = await run('sensitive-mask', { fieldName: 'budget', value: '5000', classification: 'financial', surface: 'ui', callerPermitted: true });
    expect(shown.displayValue).toBe('5000');
    expect((await run('sensitive-mask', { fieldName: 'name', value: 'P1', classification: 'public', surface: 'export' })).decision)
      .toBe('shown_by_permission');
  });
});
