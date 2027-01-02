import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WBS21_OPS, criticalPath, wbs21Decide } from '../src/pmo-wbs21/wbs21.dispatch';

const cfg = { toleranceDays: 5, waveGateMinReadiness: 90, materialMinReadiness: 100, benchmarkMinSample: 3, whatIfEnabled: true };

describe('wbs21 operations', () => {
  it('covers 21 items with typed fields, one operation each', () => {
    expect(WBS21_OPS).toHaveLength(23);
    expect(new Set(WBS21_OPS.map((o) => o.item)).size).toBe(21);
    for (const op of WBS21_OPS) expect(op.fields.length).toBeGreaterThan(0);
  });
  it('WBS package rejects scope overlap; tree rolls up leaves only without double counting', () => {
    expect(() => wbs21Decide('wbs-package', { code: '1.1', phase: 'build', output: 'site', owner: 'pm', scopeIn: 'tower', scopeOut: 'tower', acceptance: 'signed', start: '2026-01-01', finish: '2026-02-01', cost: 10, dictionary: 'd' }, cfg, [])).toThrow(/overlap/);
    const tree = wbs21Decide('wbs-tree', { nodes: '1||0|999\n1.1|1|50|100\n1.2|1|100|100', baselineFrozen: 'true' }, cfg, []);
    expect(tree.cost).toBe(200); expect(tree.progressPercent).toBe(75); expect(tree.parentChildDoubleCount).toBe(false);
    expect(() => wbs21Decide('wbs-tree', { nodes: '1|2|0|1\n2|1|0|1', baselineFrozen: 'true' }, cfg, [])).toThrow(/cycle/);
  });
  it('task context, blocked fields and verified completion', () => {
    expect(() => wbs21Decide('task-context', { project: 'PMIS', phase: 'build', packageCode: '1.1', origin: 'package', linkedProject: 'OTHER' }, cfg, [])).toThrow(/another project/);
    expect(() => wbs21Decide('task-fields', { owner: 'a', assignees: 'b', reviewer: 'c', due: '2026-01-01', priority: 'high', effortHours: 4, status: 'blocked', dependencies: '', evidence: '' }, cfg, [])).toThrow(/blocked/);
    expect(wbs21Decide('task-complete', { action: 'complete', evidenceVerified: 'false', reviewVerified: 'false' }, cfg, []).decision).toBe('not-completed-unverified');
    expect(wbs21Decide('task-complete', { action: 'complete', evidenceVerified: 'true', reviewVerified: 'false' }, cfg, []).decision).toBe('completed');
    expect(() => wbs21Decide('task-complete', { action: 'reopen', evidenceVerified: 'true', reviewVerified: 'true' }, cfg, [])).toThrow(/reason and an approval/);
  });
  it('sequence check blocks cycles, isolated and ownerless nodes before publish', () => {
    const bad = wbs21Decide('sequence-check', { nodes: 'A|owner\nB|\nC|owner', links: 'A>B\nB>A' }, cfg, []);
    expect(bad.decision).toBe('publish-blocked'); expect(bad.cycle).toBe(true);
    expect(bad.isolated as string[]).toContain('C'); expect(bad.ownerless as string[]).toContain('B');
    const ok = wbs21Decide('sequence-check', { nodes: 'A|o\nB|o', links: 'A>B' }, cfg, []);
    expect(ok.decision).toBe('sequence-valid');
  });
  it('baseline/forecast/actual stay separate; critical path and float are computed', () => {
    const cp = criticalPath([{ code: 'A', duration: 3, preds: [] }, { code: 'B', duration: 2, preds: ['A'] }, { code: 'C', duration: 1, preds: ['A'] }]);
    expect(cp.finishDays).toBe(5); expect(cp.critical).toEqual(['A', 'B']); expect(cp.floatDays.C).toBe(1);
    expect(() => wbs21Decide('baseline-forecast-actual', { tasks: 'A|3|', baselineFinish: '2026-01-03', forecastFinish: '2026-01-04', actualFinish: '', baselineEdit: 'silent' }, cfg, [])).toThrow(/never edited silently/);
    const r = wbs21Decide('governing-date-change', { node: 'A', oldDate: '2026-01-01', newDate: '2026-01-20', dependents: 'B,C', milestones: 'M1', gate: 'G2' }, cfg, []);
    expect(r.decision).toBe('impact-shown-approval-required'); expect(r.shiftDays).toBe(19);
  });
  it('workflow: published immutable, transition checks, publish check with allowlist', () => {
    expect(() => wbs21Decide('workflow-lifecycle', { workflow: 'wf', version: 2, action: 'edit-published', migrationApproved: 'false', rollbackPlan: '' }, cfg, [])).toThrow(/immutable/);
    const tr = wbs21Decide('workflow-transition', { fromState: 'draft', toState: 'review', role: 'pm', allowedRoles: 'pm,lead', guard: 'pass', fieldsComplete: 'true', evidence: 'doc1', shape: 'controlled-loop', loopBound: 3 }, cfg, []);
    expect(tr.decision).toBe('transition-allowed'); expect(tr.sequenceCycleRuleAppliedToWorkflow).toBe(false);
    const chk = wbs21Decide('workflow-check', { states: 'start:draft\nreview\nend:done\nlost', transitions: 'draft>review|owner|notify\nreview>done||delete-all' }, cfg, []);
    expect(chk.decision).toBe('publish-blocked');
    expect(chk.unreachable as string[]).toContain('lost'); expect((chk.disallowedAuto as unknown[]).length).toBe(1);
  });
  it('launch waves, material readiness, scenario promotion only with can_approve', () => {
    const waves = wbs21Decide('launch-waves', { sites: 'S1|W1|95\nS2|W1|80\nS3|W2|100' }, cfg, []);
    expect((waves.waves as Array<{ gate: string }>)[0]!.gate).toBe('hold');
    const mat = wbs21Decide('material-readiness', { site: 'S1', wave: 'W1', items: 'antenna|10|10\ncable|5|3' }, cfg, []);
    expect(mat.decision).toBe('material-short'); expect(mat.readinessPercent).toBe(86.7);
    const scen = { scenarios: 'base|30|100|low\nfast|20|140|medium', chosen: 'fast' };
    expect(wbs21Decide('scenario-promote', scen, cfg, []).decision).toBe('approval-requested-can-approve-required');
    expect(wbs21Decide('scenario-promote', scen, cfg, ['approvals.approve']).decision).toBe('promoted-to-approved-plan');
  });
  it('stakeholder, benchmarking, capability and contractor 360 aggregation only', () => {
    const bench = wbs21Decide('benchmarking', { rows: 'project|P1|cost-per-on-air|10|5\nregion|R1|cost-per-on-air|12|2' }, cfg, []);
    expect(bench.excludedSmallSample).toBe(1);
    const cap = wbs21Decide('capability-map', { capabilities: 'grid_power design|power|3|5\noptical_fiber splicing|fiber|5|5' }, cfg, []);
    expect((cap.gaps as unknown[]).length).toBe(1);
    const c360 = wbs21Decide('contractor-360', { rows: 'ACME|90|80|1|12' }, cfg, []);
    expect(c360.aggregationOnly).toBe(true); expect(c360.rawOrPersonalData).toBe(false);
  });
  it('what-if never touches the approved plan; risk warning is a cited range', () => {
    const wi = wbs21Decide('what-if', { tasks: 'A|3|\nB|2|A', changeKind: 'task-delay', target: 'A', days: 4, citations: 'plan v3' }, cfg, []);
    expect(wi.approvedFinishDays).toBe(5); expect(wi.scenarioFinishDays).toBe(9); expect(wi.approvedPlanTouched).toBe(false);
    const risk = wbs21Decide('risk-early-warning', { signals: 'delay|task A late|report 7|4\nqc|NCR open|qc 2|3', mitigationDraft: 'add crew' }, cfg, []);
    expect(risk.probabilityImpactRange).toBe('medium'); expect(risk.falsePrecisionNumber).toBe(false);
    expect(risk.mitigationNeedsHumanApproval).toBe(true);
    expect(() => wbs21Decide('risk-early-warning', { signals: 'delay|late||4', mitigationDraft: 'x' }, cfg, [])).toThrow(/citation/);
  });
  it('initiation scope: author is the signed-in user; approval needs a real grant and another person', () => {
    const body = { project: 'PMIS', version: 1, statement: 'Deliver region A', scopeIn: 'survey',
      exclusions: 'core network', requirements: 'R1|Survey every site|charter|signed report|1.1|initiation',
      assumptions: 'access granted', constraints: 'budget fixed', author: 'someone-else', decision: 'draft' };
    const draft = wbs21Decide('initiation-scope', body, cfg, [], { userId: 'pm-1' });
    expect(draft.authorId).toBe('pm-1'); expect(draft.frozen).toBe(false);
    expect(() => wbs21Decide('initiation-scope', { ...body, author: 'pm-1', decision: 'approve' },
      cfg, ['approvals.approve'], { userId: 'pm-1' })).toThrow(/never approves/);
    expect(() => wbs21Decide('initiation-scope', { ...body, author: 'pm-1', decision: 'approve' },
      cfg, [], { userId: 'sponsor-1' })).toThrow(/needs approvals\.approve/);
    const approved = wbs21Decide('initiation-scope', { ...body, author: 'pm-1', decision: 'approve' },
      cfg, ['approvals.approve'], { userId: 'sponsor-1' });
    expect(approved.approverId).toBe('sponsor-1'); expect(approved.frozen).toBe(true);
  });
  it('AI creation draft: WBS kind with values/relations; no fabricated reviewer, approver or grant', () => {
    const body = { action: 'propose', kind: 'wbs', request: 'add the survey package', title: 'Survey',
      project: 'PMIS', phase: 'initiation', packageCode: '1', owner: 'pm-1',
      start: '2026-01-01', finish: '2026-02-01', dependencies: '', evidence: 'charter p.2',
      sources: 'charter', values: 'code=1.1', attributes: 'skill=survey',
      relations: 'parent:1', assignees: 'eng-1,eng-2', current: '', requestedBy: 'ignored',
      reason: '', idempotencyKey: 'k-wbs-1' };
    const proposed = wbs21Decide('ai-creation-draft', body, cfg, [], { userId: 'pm-1' });
    expect(proposed.state).toBe('draft'); expect(proposed.requestedBy).toBe('pm-1');
    expect(proposed.official).toBe(false);
    expect((proposed.diff as Array<{ field: string }>).map((d) => d.field))
      .toContain('relations');
    // The requester cannot approve their own draft, even with a grant.
    expect(() => wbs21Decide('ai-creation-draft',
      { ...body, action: 'approve', requestedBy: 'pm-1' }, cfg,
      ['deliverables.approve'], { userId: 'pm-1' })).toThrow(/never reviews/);
    // Another person without the grant cannot approve either.
    expect(() => wbs21Decide('ai-creation-draft',
      { ...body, action: 'approve', requestedBy: 'pm-1' }, cfg, [],
      { userId: 'sponsor-1' })).toThrow(/deliverables\.approve/);
    const approved = wbs21Decide('ai-creation-draft',
      { ...body, action: 'approve', requestedBy: 'pm-1' }, cfg,
      ['deliverables.approve'], { userId: 'sponsor-1' });
    expect(approved.state).toBe('approved'); expect(approved.official).toBe(true);
    expect(approved.decidedBy).toBe('sponsor-1');
    // Publishing a workflow draft needs the real grants; none are added.
    const wf = { ...body, kind: 'workflow', relations: '', action: 'publish', requestedBy: 'pm-1' };
    expect(() => wbs21Decide('ai-creation-draft', wf, cfg, [], { userId: 'sponsor-1' }))
      .toThrow(/workflow_versions\.approve/);
    expect(() => wbs21Decide('ai-creation-draft', wf, cfg,
      ['workflow_versions.approve'], { userId: 'sponsor-1' }))
      .toThrow(/workflow_versions\.edit/);
    const published = wbs21Decide('ai-creation-draft', wf, cfg,
      ['workflow_versions.approve', 'workflow_versions.edit'], { userId: 'sponsor-1' });
    expect(published.state).toBe('published');
  });
});

describe('pmo-wbs ownership boundary (item 31)', () => {
  const read = (rel: string): string => readFileSync(join(__dirname, rel), 'utf8');
  it('pmo-wbs21 is ai-draft-session/dispatch only and never writes core WBS directly', () => {
    for (const rel of ['../src/pmo-wbs21/wbs21.service.ts', '../src/pmo-wbs21/wbs21.dispatch.ts', '../src/pmo-wbs21/ai-draft-session.ts', '../src/pmo-wbs21/wbs21.controller.ts']) {
      const src = read(rel);
      expect(src, rel).not.toMatch(/INSERT INTO\s+(public\.)?pmo_wbs/);
      expect(src, rel).not.toMatch(/UPDATE\s+(public\.)?pmo_wbs/);
      expect(src, rel).not.toMatch(/DELETE FROM\s+(public\.)?pmo_wbs/);
      // Nor through the owner's write doors: wbs21 never calls them.
      expect(src, rel).not.toMatch(/pmo_wbs_(node|dependency|node_structure)_(save|hide)/);
      expect(src, rel).not.toMatch(/pmo_(structure_node|control_account)_save/);
    }
    expect(read('../src/pmo-wbs21/wbs21.service.ts')).toContain('pmo-wbs is the sole owner of core WBS logic');
  });
  it('core WBS write doors live in pmo-wbs, not in pmo-wbs21', () => {
    const owner = read('../src/pmo-wbs/pmo-wbs.service.ts');
    expect(owner).toContain('pmo_wbs_node_save(');
    expect(owner).toContain('pmo_wbs_dependency_save(');
    expect(read('../src/pmo-wbs21/wbs21.dispatch.ts')).toContain('never reviews, approves, rejects or publishes their own AI draft');
  });
  it('acceptance 3/6: approval powers are real grid grants, never fabricated in wbs21', () => {
    const svc = read('../src/pmo-wbs21/wbs21.service.ts');
    for (const grant of ["['approvals', 'approve']", "['change_control', 'approve']",
      "['deliverables', 'approve']", "['workflow_versions', 'approve']", "['workflow_versions', 'edit']"]) {
      expect(svc).toContain(grant);
    }
    expect(svc).not.toMatch(/can_execute\s*[:=]\s*true/);
    expect(svc).toContain('never the author');
  });
  it('acceptance 4/6: an AI draft enters the project only on human approval', () => {
    const svc = read('../src/pmo-wbs21/wbs21.service.ts');
    expect(svc).toContain('entersProjectOnlyOnApproval: true');
    expect(svc).toContain('parallelWorkflowEngine: false');
    expect(svc).toContain('the AI never approves, sends or activates');
  });
  it('acceptance 5/6: wbs21 imports no core WBS write service', () => {
    for (const rel of ['../src/pmo-wbs21/wbs21.service.ts', '../src/pmo-wbs21/wbs21.dispatch.ts', '../src/pmo-wbs21/ai-draft-session.ts']) {
      const src = read(rel);
      expect(src, rel).not.toMatch(/from '\.\.\/pmo-wbs\/pmo-wbs\.service'/);
      expect(src, rel).not.toMatch(/PmoWbsService/);
    }
  });
  it('acceptance 6/6: the boundary is declared once, in the wbs21 service header', () => {
    const svc = read('../src/pmo-wbs21/wbs21.service.ts');
    expect(svc).toContain('Ownership boundary (item 31)');
    expect(svc).toContain('ai-draft-session/dispatch');
    expect(svc).toContain('never writes WBS');
  });
});
