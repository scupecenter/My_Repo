import { describe, expect, it } from 'vitest';
import { bundleNotifications, BUNDLE_DEFAULTS, type BundleRow } from './notifyBundle';

const on = { ...BUNDLE_DEFAULTS, enabled: true };
const row = (id: string, kind: string, hoursAgo: number, entity?: string, read = false, link?: string): BundleRow => ({
  id, kind, created_at: new Date(Date.UTC(2026, 11, 7, 12) - hoursAgo * 3_600_000).toISOString(), read_at: read ? 'x' : null,
  entity_type: entity ? 'task' : null, entity_id: entity ?? null, link: link ?? null,
});

describe('bundleNotifications (GAP2-04)', () => {
  it('changes nothing while switched off', () => {
    const rows = [row('1', 'mention', 0, 'a'), row('2', 'mention', 1, 'a'), row('3', 'mention', 2, 'a')];
    expect(bundleNotifications(rows).map((b) => b.count)).toEqual([1, 1, 1]);
  });
  it('folds notices of one kind about one record into the newest, with a count and the unread number', () => {
    const rows = [row('1', 'mention', 0, 'a'), row('2', 'mention', 1, 'a', true), row('3', 'mention', 2, 'a'), row('4', 'mention', 3, 'b')];
    const out = bundleNotifications(rows, on);
    expect(out.map((b) => [b.head.id, b.count, b.unread])).toEqual([['1', 3, 2], ['4', 1, 1]]);
    expect(out[0]!.members.map((m) => m.id)).toEqual(['1', '2', '3']);
  });
  it('does not fold fewer than min_count, other kinds, or notices outside the window', () => {
    expect(bundleNotifications([row('1', 'mention', 0, 'a'), row('2', 'mention', 1, 'a')], on).map((b) => b.count)).toEqual([1, 1]);
    expect(bundleNotifications([row('1', 'mention', 0, 'a'), row('2', 'task_returned', 1, 'a'), row('3', 'mention', 2, 'a')], on).map((b) => b.head.id)).toEqual(['1', '2', '3']);
    const far = [row('1', 'mention', 0, 'a'), row('2', 'mention', 30, 'a'), row('3', 'mention', 31, 'a')];
    expect(bundleNotifications(far, on).map((b) => b.count)).toEqual([1, 1, 1]);
    expect(bundleNotifications(far, { ...on, window_hours: 48 }).map((b) => b.count)).toEqual([3]);
  });
  it('uses the link when there is no entity and never folds a notice with neither', () => {
    const l = (id: string, h: number) => row(id, 'system', h, undefined, false, '/x');
    expect(bundleNotifications([l('1', 0), l('2', 1), l('3', 2)], on).map((b) => b.count)).toEqual([3]);
    expect(bundleNotifications([row('1', 'system', 0), row('2', 'system', 1), row('3', 'system', 2)], on).map((b) => b.count)).toEqual([1, 1, 1]);
  });
});
