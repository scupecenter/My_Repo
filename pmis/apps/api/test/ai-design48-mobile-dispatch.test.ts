import { describe, expect, it } from 'vitest';
import { MOBILE_SURFACE, dispatchMobile } from '../src/ai-design48/mobile.dispatch';
describe('design48 mobile service dispatch', () => {
  it('surface carries 8 items and admin contract', () => {
    expect(MOBILE_SURFACE.items).toHaveLength(8);
    expect(MOBILE_SURFACE.surface.admin.guards.length).toBeGreaterThan(0);
  });
  it('write proposal needs approval, offline conflict to review', () => {
    expect((dispatchMobile('write-proposal', { kind: 'edit', source: 'a', proposed: 'b' }) as { requiresApproval: boolean }).requiresApproval).toBe(true);
    const s = dispatchMobile('offline-sync', { drafts: [{ id: 'd1', payload: {}, baseVersion: 1, queuedAt: 'x' }, { id: 'd2', payload: {}, baseVersion: 1, queuedAt: 'x' }], serverVersions: { d1: 1, d2: 3 } }) as { push: string[]; conflictReview: string[] };
    expect(s.push).toEqual(['d1']); expect(s.conflictReview).toEqual(['d2']);
  });
  it('session security, device acceptance, wipe second approval', () => {
    expect((dispatchMobile('session-state', { lastAuthAt: '2026-12-14T00:00:00Z', now: '2026-12-15T00:00:00Z' }) as { state: string }).state).toBe('expired-reauth');
    expect((dispatchMobile('device-acceptance', { results: [] }) as { complete: boolean }).complete).toBe(false);
    expect((dispatchMobile('admin-action', { action: 'request-wipe-with-approval', permissions: ['ai.mobile.admin'], secondApproval: false }) as { allowed: boolean }).allowed).toBe(false);
  });
});
