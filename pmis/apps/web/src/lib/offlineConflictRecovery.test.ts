import { describe, expect, it } from 'vitest';
import { conflictInboxItem, offlineRetryDelaySeconds, planOfflineConflictRecovery, resolveConflictInboxItem } from './offlineConflictRecovery';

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

describe('horizontal completion: conflict inbox', () => {
  const on = { enabled: true, autoMergeNonOverlapping: true, attachmentFields: ['photos'] };
  const base = { title: 'A', tags: ['a'], photos: ['p1'] };
  const local = { title: 'mine', tags: ['a', 'b'], photos: ['p1', 'p2'] };
  const server = { title: 'theirs', tags: ['a', 'c'], photos: ['p1', 'p3'] };
  it('builds an inbox item with attachment conflicts named', () => {
    const item = conflictInboxItem(on, 'c1', 'rec1', 7, planOfflineConflictRecovery(on, base, local, server));
    expect(item.serverVersion).toBe(7);
    expect(item.fields.map((x) => x.field)).toEqual(['photos', 'tags', 'title']);
    expect(item.attachmentFields).toEqual(['photos']);
  });
  it('resolves per-field mine/theirs/merge with audit and notify', () => {
    const item = conflictInboxItem(on, 'c1', 'rec1', 7, planOfflineConflictRecovery(on, base, local, server));
    const r = resolveConflictInboxItem(on, item, server, { title: 'mine', tags: 'merge', photos: 'theirs' });
    expect(r.decision).toBe('resolved');
    expect(r.merged).toEqual({ title: 'mine', tags: ['a', 'c', 'b'], photos: ['p1', 'p3'] });
    expect(r.audit.action).toBe('offline_conflict_resolved');
    expect(r.notifyOwner).toBe(true);
  });
  it('holds without a choice, on scalar merge, and while off', () => {
    const item = conflictInboxItem(on, 'c1', 'rec1', 7, planOfflineConflictRecovery(on, base, local, server));
    expect(resolveConflictInboxItem(on, item, server, { title: 'mine' }).decision).toBe('manual_review');
    expect(resolveConflictInboxItem(on, item, server, { title: 'merge', tags: 'merge', photos: 'mine' }).decision).toBe('manual_review');
    expect(resolveConflictInboxItem(null, item, server, { title: 'mine', tags: 'merge', photos: 'mine' }).decision).toBe('manual_review');
  });
  it('keeps recovered non-conflicting local fields in the resolution (no silent drop)', () => {
    const plan = planOfflineConflictRecovery(on, { title: 'A' }, { title: 'mine', note: 'new' }, { title: 'theirs' });
    const item = conflictInboxItem(on, 'c2', 'rec1', 8, plan);
    expect(item.recovered).toEqual({ note: 'new' });
    const r = resolveConflictInboxItem(on, item, { title: 'theirs' }, { title: 'theirs' });
    expect(r.decision).toBe('resolved');
    expect(r.merged).toEqual({ title: 'theirs', note: 'new' });
    expect(r.audit.recoveredFields).toEqual(['note']);
  });
  it('attachment merge keeps both versions; notify follows the setting', () => {
    const item = conflictInboxItem(on, 'c3', 'rec1', 7, planOfflineConflictRecovery(on, base, local, server));
    const r = resolveConflictInboxItem({ ...on, notifyOnResolve: false }, item, server, { title: 'mine', tags: 'theirs', photos: 'merge' });
    expect(r.merged?.photos).toEqual(['p1', 'p3', 'p2']);
    expect(r.notifyOwner).toBe(false);
    expect(r.audit.attachmentFields).toEqual(['photos']);
  });
});
