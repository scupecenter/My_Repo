/** PLC risk doors/surfaces (carrier #3869). Pure: no database, no writes. */
import { describe, expect, it } from 'vitest';
import {
  PLC_RISK_DOORS,
  PLC_RISK_DOOR_SETTINGS_DEFAULTS,
  assertPlcRiskDoorAccess,
  assertPlcRiskMobileDraft,
  buildPlcRiskEvent,
  effectivePlcRiskDoorSettings,
  plcRiskDashboardRows,
  projectPlcRiskForSurface,
  validatePlcRiskDoorSettings,
} from '../src/pmo-risk/plc-risk-doors';
import {
  assessPlcGateRisks,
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

const response = {
  strategy: 'mitigate' as const,
  status: 'in_progress' as const,
  ownerId: 'owner-2',
  dueDate: '2026-12-20',
};

describe('plc risk doors: one catalogue, preview only', () => {
  it('every door writes nothing and names its permission and audit event', () => {
    expect(PLC_RISK_DOORS).toHaveLength(7);
    for (const door of PLC_RISK_DOORS) {
      expect(door.writes).toBe(false);
      expect(door.previewOnly).toBe(true);
      expect(door.permission).toMatch(/^plc\.risk\./);
      expect(door.auditEvent).toMatch(/^plc\.risk\./);
      expect(door.surfaces.length).toBeGreaterThan(0);
    }
  });

  it('AI reaches only the gate read and the proposal draft', () => {
    const read = assertPlcRiskDoorAccess({
      door: 'gate_assessment',
      surface: 'ask',
      actorKind: 'ai',
      permissions: ['plc.risk.gate.read'],
    });
    expect(read.mode).toBe('read');
    expect(read.writes).toBe(false);
    for (const door of ['realise_preview', 'close_verification_preview', 'export'] as const) {
      expect(() =>
        assertPlcRiskDoorAccess({
          door,
          surface: 'api',
          actorKind: 'ai',
          permissions: ['plc.risk.realise', 'plc.risk.verify', 'plc.risk.export'],
          settings: { export_enabled: true },
        }),
      ).toThrow(/AI\/Ask has no/);
    }
  });

  it('external actors are read-only and the door is off by default', () => {
    expect(() =>
      assertPlcRiskDoorAccess({
        door: 'external_read',
        surface: 'external',
        actorKind: 'external',
        permissions: ['plc.risk.external_read'],
      }),
    ).toThrow(/disabled in settings/);
    const read = assertPlcRiskDoorAccess({
      door: 'external_read',
      surface: 'external',
      actorKind: 'external',
      permissions: ['plc.risk.external_read'],
      settings: { external_read_enabled: true },
    });
    expect(read.mode).toBe('read');
    expect(() =>
      assertPlcRiskDoorAccess({
        door: 'realise_preview',
        surface: 'api',
        actorKind: 'external',
        permissions: ['plc.risk.realise'],
      }),
    ).toThrow(/read-only/);
  });

  it('surface, current permission and settings each refuse on their own', () => {
    expect(() =>
      assertPlcRiskDoorAccess({
        door: 'realise_preview',
        surface: 'dashboard',
        actorKind: 'human',
        permissions: ['plc.risk.realise'],
      }),
    ).toThrow(/does not appear/);
    expect(() =>
      assertPlcRiskDoorAccess({
        door: 'realise_preview',
        surface: 'web',
        actorKind: 'human',
        permissions: [],
      }),
    ).toThrow(/missing current permission/);
    expect(() =>
      assertPlcRiskDoorAccess({
        door: 'ai_proposal',
        surface: 'ask',
        actorKind: 'ai',
        permissions: ['plc.risk.propose'],
      }),
    ).toThrow(/disabled in settings/);
  });

  it('stored switches decide every preview door; a closed switch refuses', () => {
    // The caller passes the stored pmo.risk.plc document whole; gate,
    // realise and close each refuse when their stored switch is off,
    // and AI refuses until the stored switch is enabled (audit 3).
    const stored = { ...PLC_RISK_DOOR_SETTINGS_DEFAULTS,
      gate_assessment_enabled: false, realise_preview_enabled: false,
      close_preview_enabled: false };
    for (const [door, permission] of [
      ['gate_assessment', 'plc.risk.gate.read'],
      ['realise_preview', 'plc.risk.realise'],
      ['close_verification_preview', 'plc.risk.verify'],
      ['ai_proposal', 'plc.risk.propose'],
    ] as const) {
      expect(() => assertPlcRiskDoorAccess({
        door, surface: 'api', actorKind: 'human', permissions: [permission], settings: stored,
      })).toThrow(/disabled in settings/);
    }
    const open = assertPlcRiskDoorAccess({
      door: 'ai_proposal', surface: 'api', actorKind: 'human',
      permissions: ['plc.risk.propose'],
      settings: { ...PLC_RISK_DOOR_SETTINGS_DEFAULTS, ai_proposal_enabled: true },
    });
    expect(open.mode).toBe('preview');
  });

  it('offline is draft/evidence only, never a gate decision', () => {
    const draft = assertPlcRiskDoorAccess({
      door: 'realise_preview',
      surface: 'mobile',
      actorKind: 'human',
      permissions: ['plc.risk.realise'],
      offline: true,
    });
    expect(draft.mode).toBe('draft');
    expect(() =>
      assertPlcRiskDoorAccess({
        door: 'gate_assessment',
        surface: 'mobile',
        actorKind: 'human',
        permissions: ['plc.risk.gate.read'],
        offline: true,
      }),
    ).toThrow(/never offline/);
  });
});

describe('plc risk door settings: full, explicit, risky doors off', () => {
  it('defaults keep AI, external, export and notification off', () => {
    expect(PLC_RISK_DOOR_SETTINGS_DEFAULTS.ai_proposal_enabled).toBe(false);
    expect(PLC_RISK_DOOR_SETTINGS_DEFAULTS.external_read_enabled).toBe(false);
    expect(PLC_RISK_DOOR_SETTINGS_DEFAULTS.export_enabled).toBe(false);
    expect(PLC_RISK_DOOR_SETTINGS_DEFAULTS.sensitive_export_enabled).toBe(false);
    expect(PLC_RISK_DOOR_SETTINGS_DEFAULTS.notification_emit_enabled).toBe(false);
    expect(PLC_RISK_DOOR_SETTINGS_DEFAULTS.gate_assessment_enabled).toBe(true);
  });

  it('unknown keys and non-booleans refuse; stored rows fall back safely', () => {
    expect(validatePlcRiskDoorSettings({ ai_proposal_enabled: true })).toEqual([]);
    expect(validatePlcRiskDoorSettings({ nope: true })).toEqual(['nope']);
    expect(validatePlcRiskDoorSettings({ export_enabled: 'yes' })).toEqual(['export_enabled']);
    expect(validatePlcRiskDoorSettings(null)).toEqual(['__root__']);
    const eff = effectivePlcRiskDoorSettings({ export_enabled: true, gate_assessment_enabled: 'x' });
    expect(eff.export_enabled).toBe(true);
    expect(eff.gate_assessment_enabled).toBe(true);
  });
});

describe('plc risk surfaces: context by reference, evidence masked', () => {
  it('projects project/version/stage/WBS and masks sensitive evidence', () => {
    const row = projectPlcRiskForSurface({
      risk: { ...risk, evidenceRef: 'site-report-44', residualBand: 'medium' },
      surface: 'mobile',
      permissions: ['plc.risk.gate.read'],
    });
    expect(row.project_id).toBe('project-1');
    expect(row.plc_version_id).toBe('plc-version-3');
    expect(row.stage_id).toBe('stage-build');
    expect(row.wbs_package_id).toBe('wbs-towers');
    expect(row.score).toBe(20);
    expect(row.band).toBe('critical');
    expect(row.evidence_ref).toBeNull();
    expect(row.evidence_masked).toBe(true);
    expect(row.residual_band).toBe('medium');
    expect(row.residual_visible).toBe(true);
    expect(row.context_visible).toBe(true);
  });

  it('sensitive evidence shows only with its own permission', () => {
    const row = projectPlcRiskForSurface({
      risk: { ...risk, evidenceRef: 'site-report-44' },
      surface: 'web',
      permissions: ['plc.risk.read_sensitive'],
    });
    expect(row.evidence_ref).toBe('site-report-44');
    expect(row.evidence_masked).toBe(false);
  });

  it('dashboard rows put blocking, then overdue, then excepted first', () => {
    const low: PlcRiskRecord = {
      ...risk,
      riskId: 'risk-low',
      probability: 1,
      impact: 2,
    };
    const overdue: PlcRiskRecord = { ...risk, riskId: 'risk-overdue', probability: 2, impact: 2 };
    const risks = [
      { ...low, responses: [] },
      { ...overdue, responses: [{ ...response, dueDate: '2026-12-01' }] },
      { ...risk, responses: [response] },
    ];
    const verdict = assessPlcGateRisks({ risks, todayIso: '2026-12-14' });
    const rows = plcRiskDashboardRows({ risks, verdict, permissions: [] });
    expect(rows.map((r) => r.risk_id)).toEqual(['risk-1', 'risk-overdue', 'risk-low']);
    expect(rows[0]!.blocking).toBe(true);
    expect(rows[1]!.overdue_response).toBe(true);
    expect(rows.every((r) => r.plc_version_id === 'plc-version-3')).toBe(true);
  });
});

describe('plc risk event and mobile draft contracts', () => {
  it('one deterministic event, audit required, #3889 sends, no external write', () => {
    const event = buildPlcRiskEvent({
      type: 'gate_blocked',
      risk,
      actorId: 'actor-1',
      occurredAt: '2026-12-14T09:00:00Z',
      correlationId: 'corr-1',
    });
    expect(event.idempotency_key).toBe('plc-risk:gate_blocked:risk-1:v2');
    expect(event.audit_required).toBe(true);
    expect(event.notification.owner).toBe('#3889');
    expect(event.notification.send_here).toBe(false);
    expect(event.external_write).toBe(false);
    expect(() =>
      buildPlcRiskEvent({
        type: 'realised',
        risk,
        actorId: 'actor-1',
        occurredAt: '2026-12-14T09:00:00Z',
        correlationId: '',
      }),
    ).toThrow(/correlation id/);
  });

  it('an offline draft is encrypted, expiring and never a decision', () => {
    const draft = assertPlcRiskMobileDraft({
      kind: 'realise_evidence',
      encrypted: true,
      userId: 'user-1',
      deviceId: 'device-1',
      expiresAt: '2026-12-15T00:00:00Z',
      nowIso: '2026-12-14T09:00:00Z',
      fingerprint: 'fp-1',
    });
    expect(draft.draft_only).toBe(true);
    expect(draft.may_realise).toBe(false);
    expect(draft.may_close).toBe(false);
    expect(draft.may_approve_gate).toBe(false);
    expect(draft.revalidate_on_sync).toBe(true);
    expect(() =>
      assertPlcRiskMobileDraft({
        kind: 'ai_proposal',
        encrypted: false,
        userId: 'user-1',
        deviceId: 'device-1',
        expiresAt: '2026-12-15T00:00:00Z',
        nowIso: '2026-12-14T09:00:00Z',
        fingerprint: 'fp-1',
      }),
    ).toThrow(/encrypted/);
    expect(() =>
      assertPlcRiskMobileDraft({
        kind: 'close_evidence',
        encrypted: true,
        userId: 'user-1',
        deviceId: 'device-1',
        expiresAt: '2026-12-14T08:00:00Z',
        nowIso: '2026-12-14T09:00:00Z',
        fingerprint: 'fp-1',
      }),
    ).toThrow(/expired/);
  });
});
