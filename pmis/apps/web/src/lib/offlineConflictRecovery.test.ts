import { describe, expect, it } from 'vitest';
import { offlineRetryDelaySeconds, planOfflineConflictRecovery } from './offlineConflictRecovery';

/**
 * Mobile offline conflict recovery: field-level three-way merge above the
 * field outbox. A conflict in the senders still needs attention and nothing
 * is overwritten there; this plan only decides how an admin-enabled recovery
 * rebases non-overlapping edits, and holds everything else for manual review.
 */
describe('offline conflict recovery', () => {
  const base = { title: 'A', note: 'n', qty: 1 };

  it('is manual review while off, exactly as before', () => {
    const plan = planOfflineConflictRecovery(null, base, { ...base, note: 'local' }, { ...base, qty: 2 });
    expect(plan.decision).toBe('manual_review');
    expect(plan.merged).toBeNull();
    expect(plan.recoveredFields).toEqual(['note']);
  });

  it('auto-merges non-overlapping fields onto the server version when enabled', () => {
    const plan = planOfflineConflictRecovery(
      { enabled: true, autoMergeNonOverlapping: true },
      base,
      { ...base, note: 'local' },
      { ...base, qty: 2 },
    );
    expect(plan.decision).toBe('auto_merged');
    expect(plan.merged).toEqual({ title: 'A', note: 'local', qty: 2 });
    expect(plan.conflicts).toEqual([]);
  });

  it('holds overlapping changes for manual review with both values kept', () => {
    const plan = planOfflineConflictRecovery(
      { enabled: true, autoMergeNonOverlapping: true },
      base,
      { ...base, title: 'local' },
      { ...base, title: 'server' },
    );
    expect(plan.decision).toBe('manual_review');
    expect(plan.conflicts).toEqual([{ field: 'title', base: 'A', local: 'local', server: 'server' }]);
    expect(plan.keepBothVersions).toBe(true);
  });

  it('never auto-merges a manual field, and detects already-in-sync', () => {
    const manual = planOfflineConflictRecovery(
      { enabled: true, autoMergeNonOverlapping: true, manualFields: ['qty'] },
      base,
      { ...base, qty: 5 },
      base,
    );
    expect(manual.decision).toBe('manual_review');
    expect(planOfflineConflictRecovery({ enabled: true, autoMergeNonOverlapping: true }, base, base, base).decision).toBe(
      'already_in_sync',
    );
  });

  it('backs off exponentially to the cap, then exhausts', () => {
    const settings = { enabled: true, backoffBaseSeconds: 30, backoffCapSeconds: 100, maxRetries: 4 };
    expect(offlineRetryDelaySeconds(settings, 0)).toBe(30);
    expect(offlineRetryDelaySeconds(settings, 1)).toBe(60);
    expect(offlineRetryDelaySeconds(settings, 2)).toBe(100);
    expect(offlineRetryDelaySeconds(settings, 4)).toBeNull();
  });
});
