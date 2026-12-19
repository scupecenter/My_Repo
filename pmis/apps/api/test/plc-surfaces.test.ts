import { describe, expect, it } from 'vitest';
import { PLC_SURFACES, plcExportAllowed, plcGateApprovalAllowed, plcOfflineProblems, plcReportVersionProblems, plcRetentionDecision, plcShareLinkUsable, plcSurfaceVisible, plcSyncPlan, plcWebhookPayload } from '../src/reports/report-custom.rules';

const now = new Date('2026-12-14T10:00:00Z');
describe('PLC-126..140 surfaces/retention/permissions/offline/reports (off by default)', () => {
  it('surface registry covers PLC-126..132 and stays hidden while off or unpermitted', () => {
    expect(PLC_SURFACES.map((s) => s.item)).toEqual(['PLC-126', 'PLC-127', 'PLC-128', 'PLC-129', 'PLC-130', 'PLC-131', 'PLC-132']);
    expect(plcSurfaceVisible(PLC_SURFACES[0]!, {}, ['plc.settings.read'])).toBe(false);
    expect(plcSurfaceVisible(PLC_SURFACES[0]!, { enabled: true }, [])).toBe(false);
    expect(plcSurfaceVisible(PLC_SURFACES[0]!, { enabled: true }, ['plc.settings.read'])).toBe(true);
  });
  it('retention: legal hold blocks, destruction needs approval + certificate (PLC-133)', () => {
    expect(plcRetentionDecision({ kind: 'evidence', age_days: 999, retention_days: 30, legal_hold: true }).action).toBe('blocked_legal_hold');
    expect(plcRetentionDecision({ kind: 'audit', age_days: 999, retention_days: 30 })).toEqual({ action: 'archive_read_only', certificate_required: false });
    expect(plcRetentionDecision({ kind: 'audit', age_days: 999, retention_days: 30, destruction_approved: true }).certificate_required).toBe(true);
  });
  it('membership is not gate approval; share links expire/revoke (PLC-134/135)', () => {
    expect(plcGateApprovalAllowed({ member: true, permissions: [] })).toBe(false);
    expect(plcGateApprovalAllowed({ member: false, permissions: ['plc.project.gate_approve'] })).toBe(true);
    expect(plcShareLinkUsable({ expires_at: '2999-01-01T00:00:00Z', scope: 'p1' }, now, 'p1')).toBe(true);
    expect(plcShareLinkUsable({ expires_at: '2999-01-01T00:00:00Z', scope: 'p1', revoked: true }, now, 'p1')).toBe(false);
  });
  it('offline drafts/evidence only, encrypted, expiring; sync idempotent + Diff (PLC-136..138)', () => {
    const ok = { kind: 'draft', encrypted: true, user_id: 'u', device_id: 'd', expires_at: '2999-01-01T00:00:00Z', fingerprint: 'f' };
    expect(plcOfflineProblems(ok, now)).toEqual([]);
    expect(plcOfflineProblems({ ...ok, kind: 'gate_approval' }, now)).toContain('offline_kind_forbidden');
    const plan = plcSyncPlan([
      { id: '1', idempotency_key: 'k1', state: 'pending' }, { id: '2', idempotency_key: 'k1', state: 'pending' },
      { id: '3', idempotency_key: 'k3', state: 'conflict' }, { id: '4', idempotency_key: 'k4', state: 'done' },
    ]);
    expect(plan.send).toEqual(['1']); expect(plan.show_diff).toEqual(['3']); expect(plan.states['4']).toBe('done');
  });
  it('reports never mix versions; export/webhook governed (PLC-139/140)', () => {
    expect(plcReportVersionProblems([{ plc_version_id: 'v1' }, { plc_version_id: 'v2' }])).toEqual(['plc_versions_mixed']);
    expect(plcExportAllowed({ permissions: ['plc.report.export'], sensitive: true })).toBe(false);
    expect(plcWebhookPayload('gate_decision', { project_id: 'p', plc_version_id: 'v' })).toEqual({ event: 'gate_decision', project_id: 'p', plc_version_id: 'v' });
  });
});
