import { describe, expect, it } from 'vitest';
import { canManuallyTransition, mobileRoute, nextNotificationState, validateNotificationLifecycleSettings, NOTIFICATION_LIFECYCLE_DEFAULTS } from '../src/notifications/notification-unified-policy.rules';

describe('ARCH46-20261221-44 unified notifications/mobile/archive-delete', () => {
  it('one mobile path: routed by center, quiet hours and opt-out respected, mandatory bypasses', () => {
    expect(mobileRoute({ deviceRegistered: true }).send).toBe(true);
    expect(mobileRoute({ deviceRegistered: true, inQuietHours: true }).reason).toBe('quiet_hours');
    expect(mobileRoute({ deviceRegistered: true, inQuietHours: true, mandatory: true }).send).toBe(true);
    expect(mobileRoute({ deviceRegistered: false }).send).toBe(false);
    expect(mobileRoute({ deviceRegistered: true, personalOptOut: true }).send).toBe(false);
    expect(mobileRoute({ deviceRegistered: true, settings: { ...NOTIFICATION_LIFECYCLE_DEFAULTS, mobilePushEnabled: false } }).send).toBe(false);
  });
  it('archive then delete by settings; legal hold and mandatory-unread never move', () => {
    const now = '2026-12-21T00:00:00Z';
    expect(nextNotificationState({ state: 'active', createdAt: '2026-01-01T00:00:00Z', read: true, now }).state).toBe('archived');
    expect(nextNotificationState({ state: 'active', createdAt: '2026-12-01T00:00:00Z', read: true, now }).state).toBe('active');
    expect(nextNotificationState({ state: 'active', createdAt: '2020-01-01T00:00:00Z', mandatory: true, read: false, now }).state).toBe('active');
    expect(nextNotificationState({ state: 'archived', createdAt: '2020-01-01T00:00:00Z', archivedAt: '2020-06-01T00:00:00Z', legalHold: true, now }).state).toBe('archived');
    expect(nextNotificationState({ state: 'archived', createdAt: '2020-01-01T00:00:00Z', archivedAt: '2020-06-01T00:00:00Z', now }).state).toBe('deleted');
  });
  it('hard delete off by default; purge needs admin, reason and settings on', () => {
    const now = '2026-12-21T00:00:00Z';
    expect(nextNotificationState({ state: 'deleted', createdAt: '2020-01-01T00:00:00Z', deletedAt: '2020-02-01T00:00:00Z', now }).state).toBe('deleted');
    const on = { ...NOTIFICATION_LIFECYCLE_DEFAULTS, hardDeleteEnabled: true };
    expect(nextNotificationState({ state: 'deleted', createdAt: '2020-01-01T00:00:00Z', deletedAt: '2020-02-01T00:00:00Z', now, settings: on }).state).toBe('purged');
    expect(canManuallyTransition({ action: 'purge', ownerId: 'u1', actorId: 'u1', authorizedProjectIds: [], settings: on }).allowed).toBe(false);
    expect(canManuallyTransition({ action: 'purge', isAdmin: true, reason: 'retention', ownerId: 'u1', actorId: 'admin', authorizedProjectIds: [], settings: on }).allowed).toBe(true);
  });
  it('manual transitions are owner/project fenced', () => {
    expect(canManuallyTransition({ action: 'delete', ownerId: 'u1', actorId: 'u2', authorizedProjectIds: [] }).allowed).toBe(false);
    expect(canManuallyTransition({ action: 'archive', ownerId: 'u1', actorId: 'u1', projectId: 'p2', authorizedProjectIds: ['p1'] }).reason).toBe('project_not_authorized');
    expect(canManuallyTransition({ action: 'archive', ownerId: 'u1', actorId: 'u1', projectId: 'p1', authorizedProjectIds: ['p1'] }).allowed).toBe(true);
  });
  it('settings validated with safe defaults', () => {
    expect(validateNotificationLifecycleSettings({}).hardDeleteEnabled).toBe(false);
    expect(() => validateNotificationLifecycleSettings({ archiveAfterDays: 0 })).toThrow();
    expect(() => validateNotificationLifecycleSettings({ nope: 1 })).toThrow();
  });
});
