import { describe, expect, it } from 'vitest';
import { retentionAction, DEFAULT_RETENTION } from '../src/notifications/notification-retention';
describe('ARCH46-44 unified retention policy', () => {
  it('archives old read, keeps unread forever by default', () => {
    expect(retentionAction({ kind: 'x', read: true, ageDays: 91, archivedDays: null })).toBe('archive');
    expect(retentionAction({ kind: 'x', read: false, ageDays: 9999, archivedDays: null })).toBe('keep');
  });
  it('purges only long-archived, legal hold exempt, disabled keeps all', () => {
    expect(retentionAction({ kind: 'x', read: true, ageDays: 999, archivedDays: 366 })).toBe('purge');
    expect(retentionAction({ kind: 'legal', read: true, ageDays: 999, archivedDays: 999 },
      { ...DEFAULT_RETENTION, legalHoldKinds: ['legal'] })).toBe('keep');
    expect(retentionAction({ kind: 'x', read: true, ageDays: 999, archivedDays: 999 },
      { ...DEFAULT_RETENTION, enabled: false })).toBe('keep');
  });
});
