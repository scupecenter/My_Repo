import { describe, expect, it } from 'vitest';
import { adminActionAllowed, deviceAcceptanceComplete, mobileAutomationAction, mobileCaptureReview, mobileWriteProposal, offlineReadLabel, offlineSync, sessionState, DEVICE_ACCEPTANCE_MATRIX } from '../src/ai-design48/mobile';
describe('design48 mobile', () => {
  it('MOB-02/04 writing diff approval and capture QC review', () => {
    const p = mobileWriteProposal('edit', 'line1', 'line1\nline2');
    expect(p.requiresApproval).toBe(true); expect(p.diff.addedLines).toEqual(['line2']);
    expect(mobileCaptureReview({ hash: 'h', priorHashes: ['h'], ocrConfidence: 0.5, extracted: {} }).requiresReview).toBe(true);
  });
  it('MOB-09/11/16 approval gates, offline sync, session lock/expiry', () => {
    const auto = { id: 'a1', name: 'x', mode: 'automatic-bounded' as const, enabled: false };
    expect(mobileAutomationAction(auto, 'enable', false).allowed).toBe(false);
    expect(offlineReadLabel('2026-12-14T08:00:00Z', '2026-12-14T10:00:00Z').stale).toBe(true);
    expect(offlineSync([{ id: 'd1', payload: {}, baseVersion: 1, queuedAt: '' }], { d1: 2 }).conflictReview).toEqual(['d1']);
    expect(sessionState('2026-12-14T00:00:00Z', '2026-12-14T20:00:00Z')).toBe('expired-reauth');
    expect(sessionState('2026-12-14T10:00:00Z', '2026-12-14T10:20:00Z')).toBe('locked');
  });
  it('MOB-18/SURF-09 real-device matrix and admin guards', () => {
    const results = DEVICE_ACCEPTANCE_MATRIX.checks.map((check) => ({ check, passed: true, realDevice: true }));
    expect(deviceAcceptanceComplete(results)).toBe(true);
    expect(deviceAcceptanceComplete(results.map((r) => ({ ...r, realDevice: false })))).toBe(false);
    expect(adminActionAllowed('request-wipe-with-approval', ['ai.mobile.admin'], false)).toBe(false);
    expect(adminActionAllowed('list-devices', ['ai.mobile.admin'], false)).toBe(true);
    expect(adminActionAllowed('list-devices', [], false)).toBe(false);
  });
});
