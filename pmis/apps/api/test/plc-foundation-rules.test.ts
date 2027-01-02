/** PLC foundation rules (carrier #3916). Pure: no database, no writes. */
import { describe, expect, it } from 'vitest';
import {
  PLC_CREATION_STEPS,
  PLC_GATE_OPTIONS,
  activatePlcAlternate,
  assertPlcConceptKind,
  assertPlcCopyCustomisation,
  assertPlcCreationSteps,
  assertPlcDelegation,
  assertPlcFieldDefinition,
  assertPlcGateDefinition,
  assertPlcGateEffects,
  assertPlcManualCreation,
  assertPlcPlanScopeUnit,
  assertPlcPracticeReference,
  assertPlcProjectHoldCancel,
  assertPlcProjectTransition,
  assertPlcResponsibilityMatrix,
  assertPlcSettingDefinition,
  assertPlcStageAction,
  assertPlcStageDefinition,
  assertPlcStageFlexibility,
  assertPlcStageTransition,
  assertPlcStagedFields,
  assertPlcTemplateComplete,
  assertPlcTemplatePreview,
  assertPlcTemplateTransition,
  assessPlcDecision,
  assessPlcFieldRequirement,
  assessPlcTransitionReadiness,
  buildPlcGapList,
  buildPlcTemplateVersion,
  conditionalPassFollowUps,
  nextPlcEscalation,
  openOrResumePlcProjectDraft,
  planPlcMaterialSettingChange,
  planPlcVersionMigration,
  plcEvidenceSatisfies,
  plcFieldVisibleOnSurface,
  plcTemplateSelectableForNewProject,
} from '../src/pmo-path/plc-foundation-rules';

const now = '2026-12-14T00:00:00Z';

describe('plc foundation: reference, template and copy', () => {
  it('PLC-002 concepts are separated, never synonyms', () => {
    expect(assertPlcConceptKind('stage', 'stage')).toBe('stage');
    expect(() => assertPlcConceptKind('stage', 'wbs')).toThrow(/not synonyms/);
    expect(() => assertPlcConceptKind('workflow', 'sequence')).toThrow(/not synonyms/);
  });
  it('PLC-003 practice reference claims no compliance and misattributes nothing', () => {
    expect(assertPlcPracticeReference({
      source: 'prince2', label: 'adapted practice',
      claimsComplianceOrCertification: false, processGroupUsedAsStage: false,
      telecomTemplateAttributedToSource: false,
    }).source).toBe('prince2');
    expect(() => assertPlcPracticeReference({
      source: 'pmi_pmbok', label: 'x', claimsComplianceOrCertification: true,
      processGroupUsedAsStage: false, telecomTemplateAttributedToSource: false,
    })).toThrow(/no compliance/);
    expect(() => assertPlcPracticeReference({
      source: 'telecom_template', label: 'x', claimsComplianceOrCertification: false,
      processGroupUsedAsStage: true, telecomTemplateAttributedToSource: false,
    })).toThrow(/not time stages/);
  });
  it('PLC-006 template approval and publishing are separate states', () => {
    expect(() => assertPlcTemplateTransition('in_review', 'published')).toThrow(/separate/);
    assertPlcTemplateTransition('approved_unpublished', 'published');
    expect(plcTemplateSelectableForNewProject('suspended_for_new')).toBe(false);
    expect(plcTemplateSelectableForNewProject('published')).toBe(true);
  });
  it('PLC-007 a published template edits into a new fingerprinted version only', () => {
    expect(() => buildPlcTemplateVersion({
      currentVersion: 2, currentState: 'published', proposedVersion: 2,
      impactClass: 'minor', changeDescription: 'x', diffPreviewed: true, payload: {},
    })).toThrow(/never edited in place/);
    const v = buildPlcTemplateVersion({
      currentVersion: 2, currentState: 'published', proposedVersion: 3,
      impactClass: 'major', changeDescription: 'new gate', diffPreviewed: true, payload: { a: 1 },
    });
    expect(v.version).toBe(3);
    expect(v.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });
  it('PLC-008/009 template completeness and preview without auto-publish', () => {
    expect(() => assertPlcTemplateComplete({ stages: ['a'] })).toThrow(/missing sections/);
    expect(assertPlcTemplatePreview({
      views: ['list', 'timeline', 'tree'], operation: 'import',
      checksumVerified: true, autoPublish: false, autoActivate: false,
    }).operation).toBe('import');
    expect(() => assertPlcTemplatePreview({
      views: ['list'], operation: 'preview',
      checksumVerified: false, autoPublish: false, autoActivate: false,
    })).toThrow(/timeline view/);
  });
  it('PLC-011/012 customisation stays inside locked floors', () => {
    const base = {
      beforeApproval: true, explicitlyPermitted: true, addsOptional: [], disablesOptional: [],
      reorders: true, removesMandatory: [], quorum: 3, quorumFloor: 2,
      toleranceCap: 10, toleranceFloor: 5, governanceFloorBreached: false,
    };
    assertPlcCopyCustomisation(base);
    expect(() => assertPlcCopyCustomisation({ ...base, removesMandatory: ['gate'] }))
      .toThrow(/never deleted/);
    expect(() => assertPlcCopyCustomisation({ ...base, quorum: 1 })).toThrow(/locked floor/);
  });
  it('PLC-015/016 atomic version migration; one plan for sites and waves', () => {
    expect(planPlcVersionMigration({
      previewedImpact: true, approved: true,
      elementMapping: [{ from: 'a', to: 'b' }], unmappedElements: [],
      previousVersionRetained: true, revalidated: true,
    }).apply).toBe('all');
    expect(() => planPlcVersionMigration({
      previewedImpact: true, approved: true, elementMapping: [],
      unmappedElements: ['gate_x'], previousVersionRetained: true, revalidated: true,
    })).toThrow(/mapped explicitly/);
    expect(() => assertPlcPlanScopeUnit({
      kind: 'site', projectId: 'p1', planProjectId: 'p1', hasParallelLifecycle: true,
      progressDiffersWithinStage: false, settingsAllowDivergentProgress: false,
      gatesRespected: true,
    })).toThrow(/parallel life cycle/);
  });
});

describe('plc foundation: stages and gates', () => {
  it('PLC-017/021 stage and gate definitions are complete', () => {
    assertPlcStageDefinition({
      objective: 'o', ownerRole: 'pm', inputs: ['i'], outputs: ['o'],
      entryConditions: ['e'], exitConditions: ['x'], evidence: ['ev'],
      gateKey: 'g', fields: ['f'], toleranceLimits: { cost: 5 },
      indicators: ['kpi'], responsibilities: ['pm'],
    });
    assertPlcGateDefinition({
      purpose: 'p', ownerRole: 'pmo', criteria: ['c'], evidence: ['e'],
      toleranceLimits: { time: 3 }, quorumPolicyRef: 'quorum-1', deadlineHours: 48,
      options: [...PLC_GATE_OPTIONS], decisionEngineRef: 'gate-engine',
    });
    expect(() => assertPlcGateDefinition({
      purpose: 'p', ownerRole: 'pmo', criteria: ['c'], evidence: ['e'],
      toleranceLimits: { time: 3 }, quorumPolicyRef: 'q', deadlineHours: 48,
      options: ['pass'], decisionEngineRef: 'g',
    })).toThrow(/conditional_pass option/);
  });
  it('PLC-018/020 stage transitions and actions are governed', () => {
    assertPlcStageTransition({
      from: 'awaiting_gate', to: 'completed', serverValidated: true, audited: true,
    });
    expect(() => assertPlcStageTransition({
      from: 'not_started', to: 'completed', serverValidated: true, audited: true,
    })).toThrow(/cannot move/);
    expect(() => assertPlcStageAction({
      action: 'close', evidenceComplete: false, milestonesVerified: true,
      governingTasksComplete: true, decisionRecorded: true,
      actorCurrentlyAuthorised: true, historyPreserved: true,
    })).toThrow(/verifies evidence/);
  });
  it('PLC-019 skip needs a scoped expiring waiver and never skips safety', () => {
    expect(() => assertPlcStageFlexibility({
      mode: 'skip', projectTypeAllows: true, gatesRespected: true, mandatory: true,
      safetyOrMandatoryAcceptance: true, now,
      waiver: { reason: 'r', scope: 's', expiresAt: '2027-01-01T00:00:00Z' },
    })).toThrow(/never skipped/);
    assertPlcStageFlexibility({
      mode: 'overlap', projectTypeAllows: true, gatesRespected: true, mandatory: true,
      safetyOrMandatoryAcceptance: false, now,
    });
  });
  it('PLC-022/024/026 conditional pass, blocked transition, gate effects', () => {
    const follow = conditionalPassFollowUps([
      { text: 'fix report', ownerId: 'u1', dueAt: '2026-12-20T00:00:00Z', closureEvidence: 'report', closed: false },
    ]);
    expect(follow.tasks).toHaveLength(1);
    expect(follow.openConditionsVisibleAtNextGate).toEqual(['fix report']);
    expect(assessPlcTransitionReadiness({
      missingEvidence: ['test'], forecastToleranceBreach: false,
      silenceOrTimeoutClaimedAsApproval: false,
    })).toEqual({ allowed: false, escalate: true, reasons: ['missing evidence: test'] });
    expect(() => assessPlcTransitionReadiness({
      missingEvidence: [], forecastToleranceBreach: false,
      silenceOrTimeoutClaimedAsApproval: true,
    })).toThrow(/never approval/);
    expect(() => assertPlcGateEffects({
      option: 'pass', definedEffects: [], compensation: undefined,
      appliedEffects: [{ target: 'budget', targetId: 'b1', effect: 'open', recorded: true }],
    })).toThrow(/not in the gate definition/);
  });
});

describe('plc foundation: creation, states and settings', () => {
  it('PLC-041/042/044/045 idempotent draft, steps, staged fields, intake gate', () => {
    expect(openOrResumePlcProjectDraft({
      idempotencyKey: 'k1', existingDraftId: 'd1', newDraftId: 'd2',
      acceptedRequestId: 'r1', draftRequestId: 'r1',
    })).toEqual({ draftId: 'd1', created: false });
    expect(assertPlcCreationSteps({
      completedSteps: [...PLC_CREATION_STEPS], surface: 'mobile',
      datesAndBudgetRequired: true,
    })).toHaveLength(6);
    expect(() => assertPlcStagedFields([
      { field: 'budget', phase: 'when_policy_requires', present: false, policyRequires: true, explicitWaiverRecorded: false },
    ])).toThrow(/explicitly waived/);
    expect(() => assertPlcManualCreation({
      intakeGateMandatory: true, intakeGatePassed: false, requestAccepted: true,
      claimedProjectApproved: false, claimedProjectActivated: false,
    })).toThrow(/never bypasses/);
  });
  it('PLC-048/049 project states and hold/cancel impact', () => {
    assertPlcProjectTransition({
      from: 'approved_not_activated', to: 'activated',
      decisionRecorded: true, reason: 'ready', audited: true,
    });
    expect(() => assertPlcProjectTransition({
      from: 'draft', to: 'activated', decisionRecorded: true, reason: 'x', audited: true,
    })).toThrow(/cannot move/);
    expect(() => assertPlcProjectHoldCancel({
      action: 'cancel', decisionRecorded: true, reason: 'r',
      impactAssessed: ['tasks'], deletesHistoryOrDecisions: false,
    })).toThrow(/impact on gates/);
  });
  it('PLC-051/054 setting definition and material change planning', () => {
    assertPlcSettingDefinition({
      key: 'plc.enabled', defaultValue: false, overrideAllowed: true, lockedAbove: false,
      minimum: null, maximum: null, effectiveFrom: now, changeOwnerRole: 'admin',
      version: 1, changeReason: 'initial',
    });
    expect(() => planPlcMaterialSettingChange({
      affectedPreviewed: true, diffPreviewed: true, application: 'silent_retroactive',
    })).toThrow(/no silent/);
    expect(planPlcMaterialSettingChange({
      affectedPreviewed: true, diffPreviewed: true, application: 'new_only',
    }).application).toBe('new_only');
  });
  it('PLC-058..062 fields, evidence, gaps and masking', () => {
    assertPlcFieldDefinition({
      scope: 'stage', key: 'budget', type: 'money', unit: null, currency: 'LYD',
      requirement: 'conditional', condition: 'funded', allowedValues: [],
      minimum: 0, maximum: null, labelAr: 'الميزانية', labelEn: 'Budget',
      sensitivity: 'confidential',
    });
    expect(assessPlcFieldRequirement({
      requirement: 'conditional', conditionMet: true, valuePresent: false,
      reasonShown: true, serverValidated: true, uiValidated: true,
      consistent: { dates: true, budgets: true, stages: true, dependencies: true },
    })).toEqual({ required: true, satisfied: false });
    expect(plcEvidenceSatisfies({
      kind: 'document', ownerId: 'u1', datedAt: now, version: 1, verified: true,
      expiresAt: '2026-12-13T00:00:00Z', superseded: false,
    }, now)).toBe(false);
    expect(buildPlcGapList([
      { kind: 'evidence', label: 'test report', directLink: '/projects/p1/evidence', closureOwnerId: 'u1' },
    ])).toHaveLength(1);
    expect(plcFieldVisibleOnSurface({
      sensitivity: 'restricted', surface: 'ai', actorPermitted: false,
    })).toBe('masked');
  });
});

describe('plc foundation: responsibilities and escalation', () => {
  it('PLC-063/064 matrix, quorum, veto and separation', () => {
    assertPlcResponsibilityMatrix({
      scope: 'gate', responsible: ['pm'], accountable: ['pmo'], consulted: [],
      informed: [], reviewers: ['qa'], approvers: ['board'],
    });
    expect(() => assertPlcResponsibilityMatrix({
      scope: 'gate', responsible: ['pm'], accountable: ['a', 'b'], consulted: [],
      informed: [], reviewers: ['qa'], approvers: ['board'],
    })).toThrow(/exactly one accountable/);
    const verdict = assessPlcDecision({
      votes: [
        { voterId: 'a', vote: 'approve', present: true },
        { voterId: 'b', vote: 'approve', present: true },
        { voterId: 'c', vote: 'abstain', present: true },
        { voterId: 'd', vote: 'reject', present: false },
      ],
      quorum: 3, vetoAllowed: false, creatorId: 'creator',
      approverIds: ['a', 'b'], executorIds: ['e'], verifierIds: ['v'],
      exceptionRequesterId: 'r', exceptionGranterId: 'g',
    });
    expect(verdict).toEqual({ decided: true, approved: true, present: 3, approvals: 2 });
  });
  it('PLC-065/066 conflict, delegation bounds and alternate scope', () => {
    expect(() => assertPlcDelegation({
      voterId: 'a', hasConflictOfInterest: true, alternateId: null, now,
      delegation: {
        delegateId: 'b', scope: 'gate', decisionKinds: ['pass'],
        expiresAt: '2027-01-01T00:00:00Z', cap: 100,
        subDelegationExplicitlyAllowed: false, isSubDelegation: false,
      },
    })).toThrow(/calls an alternate/);
    expect(activatePlcAlternate({
      alternateId: 'alt', activation: 'manual', principalAbsent: true,
      settingAllowsAutomatic: false, scope: 'gate', expiresAt: '2027-01-01T00:00:00Z',
      now, visibleRecordIds: ['r1'], neededRecordIds: ['r1'],
    }).alternateId).toBe('alt');
  });
  it('PLC-068 expiry escalates up the ladder, never approves', () => {
    expect(nextPlcEscalation({
      current: null, deadlineExpired: true, reason: 'no decision',
      claimedApprovalByExpiry: false,
    })).toBe('reminder');
    expect(nextPlcEscalation({
      current: 'alternate', deadlineExpired: true, reason: 'still none',
      claimedApprovalByExpiry: false,
    })).toBe('higher_authority');
    expect(() => nextPlcEscalation({
      current: null, deadlineExpired: true, reason: 'x', claimedApprovalByExpiry: true,
    })).toThrow(/never approves/);
  });
});
