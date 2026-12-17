/** PLC risk writing-door semantics (carrier #3869, migration 9924).
 * Pure: the SQL doors re-check the same rules at apply time; these
 * tests pin the stored-settings defaults and the write invariants the
 * SQL mirrors (idempotency, separation, residual-critical refusal). */
import { describe, expect, it } from 'vitest';
import {
  PLC_RISK_DOOR_SETTINGS_DEFAULTS,
  mergePlcRiskDoorSettings,
  validatePlcRiskDoorSettings,
} from '../src/pmo-risk/plc-risk-doors';
import {
  bindPlcRiskToRegister,
  closePlcIssueByVerification,
  plcRealiseRiskKey,
  realisePlcRisk,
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

describe('plc risk stored settings (pmo.risk.plc seed)', () => {
  it('risky doors are off by default, working doors on', () => {
    expect(PLC_RISK_DOOR_SETTINGS_DEFAULTS).toEqual({
      gate_assessment_enabled: true,
      realise_preview_enabled: true,
      close_preview_enabled: true,
      ai_proposal_enabled: false,
      external_read_enabled: false,
      export_enabled: false,
      sensitive_export_enabled: false,
      mobile_draft_enabled: true,
      notification_emit_enabled: false,
      initiation: {
        enabled: true, plan_required: true, min_top_risks: 3,
        require_within_appetite: true, require_response_for_high: true,
        review_cadence_days: 14, ai_draft_enabled: false, notify_on_blocked: true,
      },
    });
  });

  it('unknown and non-boolean keys refuse', () => {
    expect(validatePlcRiskDoorSettings({ ai_proposal_enabled: true })).toEqual([]);
    expect(validatePlcRiskDoorSettings({ ai_write_enabled: true })).toEqual([
      'ai_write_enabled',
    ]);
    expect(validatePlcRiskDoorSettings({ export_enabled: 'yes' })).toEqual([
      'export_enabled',
    ]);
    expect(validatePlcRiskDoorSettings({ initiation: { min_top_risks: 5 } })).toEqual([]);
    expect(validatePlcRiskDoorSettings({ initiation: { nope: true } })).toEqual([
      'initiation.nope',
    ]);
  });

  it('a panel save without initiation keeps the stored custom initiation', () => {
    const custom = {
      enabled: false, plan_required: false, min_top_risks: 7,
      require_within_appetite: false, require_response_for_high: false,
      review_cadence_days: 30, ai_draft_enabled: true, notify_on_blocked: false,
    };
    const current = {
      ...PLC_RISK_DOOR_SETTINGS_DEFAULTS,
      ai_proposal_enabled: true,
      initiation: custom,
    };
    // Exactly the nine switches PlcRiskPanel sends, no initiation key.
    const panelSave = {
      gate_assessment_enabled: true,
      realise_preview_enabled: false,
      close_preview_enabled: true,
      ai_proposal_enabled: true,
      external_read_enabled: false,
      export_enabled: true,
      sensitive_export_enabled: false,
      mobile_draft_enabled: true,
      notification_emit_enabled: false,
    };
    const merged = mergePlcRiskDoorSettings(current, panelSave);
    expect(merged.initiation).toEqual(custom);
    expect(merged.realise_preview_enabled).toBe(false);
    expect(merged.export_enabled).toBe(true);
    // A partial initiation patch keeps its absent custom sub-keys, and
    // an absent switch keeps its stored value instead of the default.
    const partial = mergePlcRiskDoorSettings(current, {
      initiation: { min_top_risks: 9 },
    });
    expect(partial.initiation).toEqual({ ...custom, min_top_risks: 9 });
    expect(partial.ai_proposal_enabled).toBe(true);
  });
});

describe('plc risk writing invariants mirrored in SQL', () => {
  it('realisation key is deterministic per risk and content version', () => {
    expect(plcRealiseRiskKey(risk)).toBe('plc-risk-realise:risk-1:v2');
    const issue = realisePlcRisk({
      risk,
      issueId: 'issue-1',
      ownerId: 'owner-2',
      dueDate: '2026-12-20',
      realisedAt: '2026-12-14',
      evidenceRef: 'evidence-1',
      actorId: 'actor-1',
      actorCurrentlyAuthorised: true,
      expectedRowVersion: 7,
    });
    expect(issue.idempotencyKey).toBe('plc-risk-realise:risk-1:v2');
    expect(issue.originRiskId).toBe('risk-1');
  });

  it('stale row version and withdrawn permission refuse with no write', () => {
    const base = {
      risk,
      issueId: 'issue-1',
      ownerId: 'owner-2',
      dueDate: '2026-12-20',
      realisedAt: '2026-12-14',
      evidenceRef: 'evidence-1',
      actorId: 'actor-1',
      actorCurrentlyAuthorised: true,
      expectedRowVersion: 7,
    };
    expect(() => realisePlcRisk({ ...base, expectedRowVersion: 6 })).toThrow(
      /stale row version/,
    );
    expect(() =>
      realisePlcRisk({ ...base, actorCurrentlyAuthorised: false }),
    ).toThrow(/refused with no write/);
  });

  it('closure needs a separate verifier and non-critical residual', () => {
    const issue = {
      issueId: 'issue-1',
      originRiskId: 'risk-1',
      projectId: 'project-1',
      plcVersionId: 'plc-version-3',
      stageId: 'stage-build',
      wbsPackageId: 'wbs-towers',
      title: risk.title,
      status: 'resolved' as const,
      ownerId: 'owner-2',
      dueDate: '2026-12-20',
      realisedAt: '2026-12-14',
      evidenceRef: 'evidence-1',
      idempotencyKey: 'plc-risk-realise:risk-1:v2',
      riskStatusAfter: 'realised' as const,
    };
    const base = {
      issue,
      resolvedBy: 'resolver-1',
      resolvedAt: '2026-12-15',
      verifiedBy: 'verifier-1',
      verifiedAt: '2026-12-16',
      verificationEvidenceRef: 'evidence-2',
      residualProbability: 2,
      residualImpact: 3,
      actorCurrentlyAuthorised: true,
    };
    expect(closePlcIssueByVerification(base).residualBand).toBe('medium');
    expect(() =>
      closePlcIssueByVerification({ ...base, verifiedBy: 'resolver-1' }),
    ).toThrow(/cannot verify their own/);
    expect(() =>
      closePlcIssueByVerification({
        ...base,
        residualProbability: 5,
        residualImpact: 5,
      }),
    ).toThrow(/still critical/);
  });
});

describe('plc risk register binding (PLC-078)', () => {
  const base = {
    risk,
    boundRegisterEntityId: null,
    registerEntityId: 'entity-1',
    registerRecordId: 'record-1',
    registerIsCurrentRisks: true,
    registerInCallerRegions: true,
    registerProbability: 4,
    registerImpact: 5,
    boundToAnotherLink: false,
    actorCurrentlyAuthorised: true,
    expectedRowVersion: 7,
  };
  it('binds once with a deterministic key; same entity again is idempotent', () => {
    const b = bindPlcRiskToRegister(base);
    expect(b.alreadyBound).toBe(false);
    expect(b.idempotencyKey).toBe('plc-risk-register-bind:risk-1:entity-1');
    expect(bindPlcRiskToRegister({ ...base, boundRegisterEntityId: 'entity-1' }).alreadyBound).toBe(true);
  });
  it('a different entity, another link, stale version or withdrawn permission refuses', () => {
    expect(() => bindPlcRiskToRegister({ ...base, boundRegisterEntityId: 'entity-2' })).toThrow(/original binding is kept/);
    expect(() => bindPlcRiskToRegister({ ...base, boundToAnotherLink: true })).toThrow(/already bound to another/);
    expect(() => bindPlcRiskToRegister({ ...base, expectedRowVersion: 6 })).toThrow(/stale row version/);
    expect(() => bindPlcRiskToRegister({ ...base, actorCurrentlyAuthorised: false })).toThrow(/no write/);
  });
  it('superseded/out-of-region record and score disagreement refuse; unrated binds', () => {
    expect(() => bindPlcRiskToRegister({ ...base, registerIsCurrentRisks: false })).toThrow(/current, not voided/);
    expect(() => bindPlcRiskToRegister({ ...base, registerInCallerRegions: false })).toThrow(/current risks regions/);
    expect(() => bindPlcRiskToRegister({ ...base, registerProbability: 1 })).toThrow(/two scores/);
    expect(bindPlcRiskToRegister({ ...base, registerProbability: null, registerImpact: null }).alreadyBound).toBe(false);
  });
});
