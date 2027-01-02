/** PLC WBS/Sequence/Workflow rules (carrier #3873). Pure. */
import { describe, expect, it } from 'vitest';
import {
  assertPlcSequenceLink,
  assertPlcSequencePublishable,
  assertPlcTask,
  assertPlcWbsBaselineChange,
  assertPlcWbsPackage,
  assertPlcWbsTree,
  assertPlcWorkflowAutomation,
  assertPlcWorkflowPublishable,
  assertPlcWorkflowTransition,
  assertPlcWorkflowTransitionAllowed,
  assertPlcWorkflowVersionUse,
  assessPlcGoverningDateChange,
  assessPlcTaskCompletion,
  plcCriticalPath,
  plcSequenceEarliestStart,
  plcWbsRollup,
  reopenPlcTask,
  resolvePlcTaskContext,
  validatePlcSequenceGraph,
  type PlcSequenceLink,
  type PlcSequenceNode,
} from '../src/pmo-wbs/plc-wbs-sequence-rules';

const nodes: PlcSequenceNode[] = [
  { id: 'a', stageCode: 'design', durationDays: 3, ownerId: 'u1' },
  { id: 'b', stageCode: 'execution', durationDays: 2, ownerId: 'u2' },
  { id: 'c', stageCode: 'execution', durationDays: 4, ownerId: 'u3' },
];
const links: PlcSequenceLink[] = [
  { fromId: 'a', toId: 'b', type: 'FS', lagDays: 0 },
  { fromId: 'a', toId: 'c', type: 'SS', lagDays: 1 },
];

describe('plc wbs: package and tree', () => {
  it('PLC-029 package definition with unique code and scope in/out', () => {
    const pkg = assertPlcWbsPackage({
      id: 'w1', code: '1.1', stageCode: 'design', deliverable: 'design pack',
      ownerId: 'u1', scopeIn: ['drawings'], scopeOut: ['civil works'],
      acceptanceCriteria: ['approved'], plannedStart: '2026-12-14T00:00:00Z',
      plannedFinish: '2026-12-20T00:00:00Z', cost: 100, currency: 'LYD',
      dictionaryDefinition: 'design deliverables',
    }, ['1.2']);
    expect(pkg.code).toBe('1.1');
    expect(() => assertPlcWbsPackage({ ...pkg, scopeOut: [] }, [])).toThrow(/scope in and scope out/);
  });
  it('PLC-030 acyclic single-parent tree, leaf rollup, frozen baseline', () => {
    const tree = [
      { id: 'root', parentId: null, progress: 0, cost: 999 },
      { id: 'a', parentId: 'root', progress: 1, cost: 100 },
      { id: 'b', parentId: 'root', progress: 0.5, cost: 100 },
    ];
    assertPlcWbsTree(tree);
    expect(plcWbsRollup(tree)).toEqual({ progress: 0.75, cost: 200 });
    expect(() => assertPlcWbsTree([
      { id: 'a', parentId: 'b', progress: 0, cost: 0 },
      { id: 'b', parentId: 'a', progress: 0, cost: 0 },
    ])).toThrow(/no cycles/);
    expect(() => assertPlcWbsBaselineChange({
      baselineFrozen: true, changeApproved: false, silentEdit: true,
    })).toThrow(/never edited silently/);
  });
});

describe('plc wbs: tasks', () => {
  it('PLC-032/033 task definition, blocker, completion and reopen', () => {
    assertPlcTask({
      id: 't1', ownerId: 'u1', assigneeIds: ['u2'], reviewerId: 'u3',
      dueAt: '2026-12-20T00:00:00Z', priority: 'high', effortHours: 8,
      state: 'blocked', dependencyIds: [], evidence: [], linkIds: [],
      blocked: { reason: 'access', removalOwnerId: 'u4', followUpAt: '2026-12-16T00:00:00Z' },
    });
    expect(assessPlcTaskCompletion({
      evidenceRequired: true, evidenceVerified: false,
      reviewRequired: true, reviewPassed: true,
    }).completable).toBe(false);
    expect(reopenPlcTask({ reason: 'defect', approved: true }).recalculate)
      .toEqual(['stage', 'milestone', 'gate']);
  });
});

describe('plc sequence', () => {
  it('PLC-034 link types, lag/lead, calendar and stage attribution', () => {
    assertPlcSequenceLink(links[0]!, nodes,
      { timezone: 'Africa/Tripoli', workingWeekdays: [0, 1, 2, 3, 4], holidays: [] }, []);
    expect(plcSequenceEarliestStart(
      { fromId: 'a', toId: 'b', type: 'FS', lagDays: 2 },
      { startDay: 0, durationDays: 3 }, 2,
    )).toBe(5);
    expect(plcSequenceEarliestStart(
      { fromId: 'a', toId: 'b', type: 'FF', lagDays: 0 },
      { startDay: 0, durationDays: 3 }, 2,
    )).toBe(1);
    expect(plcSequenceEarliestStart(
      { fromId: 'a', toId: 'b', type: 'SF', lagDays: 4 },
      { startDay: 0, durationDays: 3 }, 2,
    )).toBe(2);
  });
  it('PLC-035 cycles refused; isolated and ownerless reported', () => {
    expect(() => validatePlcSequenceGraph(nodes, [
      ...links, { fromId: 'b', toId: 'a', type: 'FS', lagDays: 0 },
    ])).toThrow(/no cycles/);
    const report = validatePlcSequenceGraph(
      [...nodes, { id: 'z', stageCode: 'design', durationDays: 1, ownerId: '' }], links,
    );
    expect(report.isolated).toEqual(['z']);
    expect(report.ownerlessTransitions).toEqual(['z']);
    expect(() => assertPlcSequencePublishable(
      [...nodes, { id: 'z', stageCode: 'design', durationDays: 1, ownerId: 'u9' }], links,
    )).toThrow(/isolated/);
  });
  it('PLC-036 critical path and float with a stated reason', () => {
    const path = plcCriticalPath(nodes, links);
    const byId = Object.fromEntries(path.map((entry) => [entry.id, entry]));
    expect(byId.a!.critical).toBe(true);
    expect(byId.b!.critical).toBe(true);
    expect(byId.c!.totalFloat).toBe(0);
    expect(byId.a!.criticalReason).toMatch(/zero total float/);
  });
  it('PLC-037 governing date change previews impact and gates approval', () => {
    expect(assessPlcGoverningDateChange({
      affectedSuccessors: ['b'], affectedMilestones: ['m1'], affectedGates: ['g1'],
      impactPreviewedBeforeSave: true, exceedsTolerance: true,
      materialImpact: false, approved: false,
    })).toEqual({ saveAllowed: false, approvalRequired: true });
    expect(() => assessPlcGoverningDateChange({
      affectedSuccessors: [], affectedMilestones: [], affectedGates: [],
      impactPreviewedBeforeSave: false, exceedsTolerance: false,
      materialImpact: false, approved: true,
    })).toThrow(/before saving/);
  });
});

describe('plc workflow', () => {
  it('PLC-038 draft/approve/publish separate; running stays on version', () => {
    expect(() => assertPlcWorkflowTransition('draft', 'published')).toThrow(/separate/);
    assertPlcWorkflowTransition('approved_unpublished', 'published');
    expect(() => assertPlcWorkflowVersionUse({
      publishedVersion: 2, editedInPlace: false, runningInstanceVersion: 1,
      migrationApproved: false, migrationReversible: false,
    })).toThrow(/stay on their workflow version/);
  });
  it('PLC-039 guarded transition; bounded loops allowed', () => {
    const transition = {
      fromState: 'review', toState: 'review', kind: 'loop' as const,
      allowedRoles: ['reviewer'], guard: 'needs_changes',
      requiredFields: ['note'], requiredEvidence: [], withinLimits: true,
      maxIterations: 3,
    };
    assertPlcWorkflowTransitionAllowed({
      transition, currentState: 'review', actorRoles: ['reviewer'],
      guardPassed: true, presentFields: ['note'], presentEvidence: [], iteration: 2,
    });
    expect(() => assertPlcWorkflowTransitionAllowed({
      transition, currentState: 'review', actorRoles: ['reviewer'],
      guardPassed: true, presentFields: ['note'], presentEvidence: [], iteration: 4,
    })).toThrow(/bound reached/);
  });
  it('PLC-040 unreachable/ownerless/no-exit caught; automation allowlist', () => {
    assertPlcWorkflowPublishable({
      states: ['start', 'review', 'done'], startState: 'start', endStates: ['done'],
      transitions: [
        { fromState: 'start', toState: 'review', ownerRole: 'pm' },
        { fromState: 'review', toState: 'done', ownerRole: 'qa' },
      ],
    });
    expect(() => assertPlcWorkflowPublishable({
      states: ['start', 'stuck', 'done'], startState: 'start', endStates: ['done'],
      transitions: [
        { fromState: 'start', toState: 'stuck', ownerRole: 'pm' },
        { fromState: 'start', toState: 'done', ownerRole: null },
      ],
    })).toThrow(/ownerless|no exit/);
    expect(() => assertPlcWorkflowAutomation({ action: 'approve_gate', audited: true }))
      .toThrow(/allowlist/);
  });
});

describe('plc task origin context (PLC-031)', () => {
  const projectId = '11111111-1111-4111-8111-111111111111';
  const pkgId = '22222222-2222-4222-8222-222222222222';
  it('inherits project/stage/package from a gate-condition origin', () => {
    const ctx = resolvePlcTaskContext({
      projectId, copyStageCodes: ['design', 'execution'],
      origin: {
        kind: 'gate_condition', originId: 'cond-1', projectId,
        stageCode: 'execution', wbsPackageId: pkgId, wbsPackageProjectId: projectId,
      },
    });
    expect(ctx).toMatchObject({
      projectId, stageCode: 'execution', wbsPackageId: pkgId,
      inherited: ['project', 'stage', 'wbs_package'],
    });
  });
  it('refuses a cross-project origin and a disagreeing explicit stage', () => {
    expect(() => resolvePlcTaskContext({
      projectId, copyStageCodes: ['design'],
      origin: {
        kind: 'stage', originId: 'design',
        projectId: '33333333-3333-4333-8333-333333333333',
        stageCode: 'design', wbsPackageId: null, wbsPackageProjectId: null,
      },
    })).toThrow(/another project/);
    expect(() => resolvePlcTaskContext({
      projectId, copyStageCodes: ['design', 'execution'],
      origin: {
        kind: 'milestone', originId: 'm1', projectId, stageCode: 'design',
        wbsPackageId: null, wbsPackageProjectId: null,
      },
      explicitStageCode: 'execution',
    })).toThrow(/disagrees with origin stage/);
  });
});
