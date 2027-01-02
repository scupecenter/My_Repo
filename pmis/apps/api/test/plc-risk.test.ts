/** PLC risk/issue rules (carrier #3869). Pure: no database, no writes. */
import { describe, expect, it } from 'vitest';
import {
  assessPlcGateRisks,
  assertPlcRiskLinkConsistent,
  assertPlcRiskResponsePlan,
  buildPlcRiskAiProposal,
  closePlcIssueByVerification,
  plcRiskBand,
  plcRiskScore,
  realisePlcRisk,
  type PlcIssueFromRisk,
  type PlcRiskRecord,
} from '../src/pmo-risk/plc-risk';

const risk: PlcRiskRecord = {
  riskId: 'risk-1',
  title: 'Tower steel delivery slips past the stage gate',
  projectId: 'project-1',
  plcVersionId: 'plc-version-3',
  stageId: 'stage-build',
  wbsPackageId: 'wbs-towers',
  probability: 4,
  impact: 5,
  status: 'open',
  ownerId: 'owner-1',
  rowVersion: 7,
  contentVersion: 2,
};

function realise(overrides: Partial<Parameters<typeof realisePlcRisk>[0]> = {}): PlcIssueFromRisk {
  return realisePlcRisk({
    risk,
    issueId: 'issue-1',
    ownerId: 'owner-2',
    dueDate: '2026-12-20',
    realisedAt: '2026-12-14',
    evidenceRef: 'site-report-44',
    actorId: 'actor-1',
    actorCurrentlyAuthorised: true,
    expectedRowVersion: 7,
    ...overrides,
  });
}

describe('plc risk: score and band vocabulary (0780)', () => {
  it('score is probability x impact with the documented bands', () => {
    expect(plcRiskScore(4, 5)).toBe(20);
    expect(plcRiskBand(1, 4)).toBe('low');
    expect(plcRiskBand(3, 3)).toBe('medium');
    expect(plcRiskBand(4, 4)).toBe('high');
    expect(plcRiskBand(5, 5)).toBe('critical');
    expect(() => plcRiskScore(0, 3)).toThrow(/1 to 5/);
    expect(() => plcRiskScore(3, 6)).toThrow(/1 to 5/);
  });

  it('a high or critical risk needs an owned, dated response', () => {
    expect(() => assertPlcRiskResponsePlan('critical', [])).toThrow(/at least one response/);
    expect(() =>
      assertPlcRiskResponsePlan('high', [
        { strategy: 'mitigate', status: 'planned', ownerId: '', dueDate: '2026-12-20' },
      ]),
    ).toThrow(/owner/);
    expect(() =>
      assertPlcRiskResponsePlan('low', []),
    ).not.toThrow();
  });

  it('cancelled responses do not count as the high/critical plan', () => {
    const cancelled = {
      strategy: 'mitigate' as const,
      status: 'cancelled' as const,
      ownerId: 'owner-1',
      dueDate: '2026-12-20',
    };
    expect(() => assertPlcRiskResponsePlan('high', [cancelled])).toThrow(
      /cancelled responses do not count/,
    );
    expect(() => assertPlcRiskResponsePlan('critical', [cancelled, cancelled])).toThrow(
      /at least one response/,
    );
    expect(() =>
      assertPlcRiskResponsePlan('high', [cancelled, { ...cancelled, status: 'planned' as const }]),
    ).not.toThrow();
  });
});

describe('plc risk: realised risk becomes an issue (PLC-078)', () => {
  it('keeps the original link, context and a deterministic idempotency key', () => {
    const issue = realise();
    expect(issue.originRiskId).toBe('risk-1');
    expect(issue.projectId).toBe('project-1');
    expect(issue.plcVersionId).toBe('plc-version-3');
    expect(issue.stageId).toBe('stage-build');
    expect(issue.wbsPackageId).toBe('wbs-towers');
    expect(issue.status).toBe('open');
    expect(issue.riskStatusAfter).toBe('realised');
    expect(issue.idempotencyKey).toBe('plc-risk-realise:risk-1:v2');
    expect(realise().idempotencyKey).toBe(issue.idempotencyKey);
  });

  it('refuses without evidence, without current permission, or on a stale version', () => {
    expect(() => realise({ evidenceRef: '' })).toThrow(/evidence/);
    expect(() => realise({ actorCurrentlyAuthorised: false })).toThrow(/no write/);
    expect(() => realise({ expectedRowVersion: 6 })).toThrow(/stale row version/);
    expect(() => realise({ dueDate: '2026-12-01' })).toThrow(/before the realisation/);
  });

  it('never creates a second issue and never realises a closed risk', () => {
    expect(() =>
      realise({ risk: { ...risk, status: 'realised', realisedIssueId: 'issue-9' } }),
    ).toThrow(/already realised as issue issue-9/);
    expect(() => realise({ risk: { ...risk, status: 'closed' } })).toThrow(/closed risk/);
  });

  it('a link into another project, version, stage or package is refused', () => {
    const base = {
      projectId: 'project-1',
      plcVersionId: 'plc-version-3',
      stageId: 'stage-build',
      wbsPackageId: 'wbs-towers',
    };
    expect(() => assertPlcRiskLinkConsistent(risk, base)).not.toThrow();
    expect(() =>
      assertPlcRiskLinkConsistent(risk, { ...base, projectId: 'project-2' }),
    ).toThrow(/another project/);
    expect(() =>
      assertPlcRiskLinkConsistent(risk, { ...base, plcVersionId: 'plc-version-4' }),
    ).toThrow(/another PLC version/);
    expect(() =>
      assertPlcRiskLinkConsistent(risk, { ...base, wbsPackageId: 'wbs-power' }),
    ).toThrow(/another WBS package/);
  });
});

describe('plc risk: closure by verification only (PLC-078)', () => {
  const resolved = { ...realise(), status: 'resolved' as const };
  const close = (overrides: Partial<Parameters<typeof closePlcIssueByVerification>[0]> = {}) =>
    closePlcIssueByVerification({
      issue: resolved,
      resolvedBy: 'resolver-1',
      resolvedAt: '2026-12-18',
      verifiedBy: 'verifier-1',
      verifiedAt: '2026-12-19',
      verificationEvidenceRef: 'inspection-7',
      residualProbability: 1,
      residualImpact: 3,
      actorCurrentlyAuthorised: true,
      ...overrides,
    });

  it('closes with a separate verifier, evidence and a visible residual band', () => {
    const closure = close();
    expect(closure.statusAfter).toBe('closed');
    expect(closure.originRiskId).toBe('risk-1');
    expect(closure.residualBand).toBe('low');
    expect(closure.residualRiskVisible).toBe(true);
  });

  it('refuses self-verification, missing evidence and unverified closure', () => {
    expect(() => close({ verifiedBy: 'resolver-1' })).toThrow(/cannot verify their own/);
    expect(() => close({ verificationEvidenceRef: '' })).toThrow(/verification evidence/);
    expect(() => close({ verifiedAt: '2026-12-17' })).toThrow(/predates/);
    expect(() => close({ issue: { ...realise(), status: 'open' } })).toThrow(/resolve it/);
    expect(() => close({ actorCurrentlyAuthorised: false })).toThrow(/no write/);
  });

  it('a still-critical residual risk stays open and escalates', () => {
    expect(() => close({ residualProbability: 5, residualImpact: 4 })).toThrow(
      /still critical/,
    );
  });
});

describe('plc risk: gate package and exceptions (PLC-023, PLC-025)', () => {
  const withResponse = {
    ...risk,
    responses: [
      {
        strategy: 'mitigate' as const,
        status: 'in_progress' as const,
        ownerId: 'owner-1',
        dueDate: '2026-12-20',
      },
    ],
  };

  it('an open critical risk blocks the gate; a low risk does not', () => {
    const verdict = assessPlcGateRisks({ risks: [withResponse], todayIso: '2026-12-14' });
    expect(verdict.gateMayProceed).toBe(false);
    expect(verdict.blockingRiskIds).toEqual(['risk-1']);
    const low = assessPlcGateRisks({
      risks: [{ ...withResponse, probability: 1, impact: 2 }],
      todayIso: '2026-12-14',
    });
    expect(low.gateMayProceed).toBe(true);
  });

  it('a reasoned, scoped, owned, expiring exception lets it proceed — visibly', () => {
    const verdict = assessPlcGateRisks({
      risks: [withResponse],
      todayIso: '2026-12-14',
      exceptions: [
        {
          riskId: 'risk-1',
          reason: 'alternative supplier contracted',
          scope: 'tower steel only',
          ownerId: 'owner-1',
          expiresAt: '2026-12-31',
          category: 'schedule',
        },
      ],
    });
    expect(verdict.gateMayProceed).toBe(true);
    expect(verdict.exceptedRiskIds).toEqual(['risk-1']);
  });

  it('safety exceptions and expired exceptions refuse; overdue responses escalate', () => {
    expect(() =>
      assessPlcGateRisks({
        risks: [withResponse],
        todayIso: '2026-12-14',
        exceptions: [
          {
            riskId: 'risk-1',
            reason: 'r',
            scope: 's',
            ownerId: 'owner-1',
            expiresAt: '2026-12-31',
            category: 'safety',
          },
        ],
      }),
    ).toThrow(/no exception for safety/);
    expect(() =>
      assessPlcGateRisks({
        risks: [withResponse],
        todayIso: '2026-12-14',
        exceptions: [
          {
            riskId: 'risk-1',
            reason: 'r',
            scope: 's',
            ownerId: 'owner-1',
            expiresAt: '2026-12-01',
            category: 'cost',
          },
        ],
      }),
    ).toThrow(/expired/);
    const overdue = assessPlcGateRisks({
      risks: [
        {
          ...withResponse,
          probability: 2,
          impact: 2,
          responses: [{ ...withResponse.responses[0]!, dueDate: '2026-12-10' }],
        },
      ],
      todayIso: '2026-12-14',
    });
    expect(overdue.overdueResponseRiskIds).toEqual(['risk-1']);
    // The overdue response blocks the gate itself, even at a low band.
    expect(overdue.gateMayProceed).toBe(false);
    expect(overdue.blockingRiskIds).toEqual(['risk-1']);
  });

  it('an overdue response blocks even an excepted high risk; a cancelled-only plan refuses', () => {
    const overdueExcepted = assessPlcGateRisks({
      risks: [
        {
          ...withResponse,
          responses: [{ ...withResponse.responses[0]!, dueDate: '2026-12-10' }],
        },
      ],
      todayIso: '2026-12-14',
      exceptions: [
        {
          riskId: 'risk-1',
          reason: 'alternative supplier contracted',
          scope: 'tower steel only',
          ownerId: 'owner-1',
          expiresAt: '2026-12-31',
          category: 'schedule',
        },
      ],
    });
    expect(overdueExcepted.gateMayProceed).toBe(false);
    expect(overdueExcepted.blockingRiskIds).toEqual(['risk-1']);
    expect(overdueExcepted.exceptedRiskIds).toEqual([]);
    expect(overdueExcepted.overdueResponseRiskIds).toEqual(['risk-1']);
    expect(() =>
      assessPlcGateRisks({
        risks: [
          {
            ...withResponse,
            responses: [{ ...withResponse.responses[0]!, status: 'cancelled' as const }],
          },
        ],
        todayIso: '2026-12-14',
      }),
    ).toThrow(/cancelled responses do not count/);
  });
});

describe('plc risk: AI is proposal and draft only', () => {
  it('builds a labelled draft and refuses every write door', () => {
    const proposal = buildPlcRiskAiProposal({
      context: risk,
      title: 'Fuel shortage delays site access',
      probability: 3,
      impact: 4,
      sources: [],
    });
    expect(proposal.draftOnly).toBe(true);
    expect(proposal.proposedBand).toBe('high');
    expect(proposal.sources[0]).toContain('inference without a source');
    for (const action of ['realise', 'close', 'approve', 'external_write']) {
      expect(() =>
        buildPlcRiskAiProposal({
          context: risk,
          title: 'x',
          probability: 1,
          impact: 1,
          sources: ['record-1'],
          requestedAction: action,
        }),
      ).toThrow(/no .* door/);
    }
  });
});
