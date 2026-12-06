import { describe, expect, it } from 'vitest';
import type { Notification } from '@/api/types';
import { groupInbox } from './inboxTriage';

const n = (id: string, kind: string, entity_type?: string, entity_id?: string) => ({ id, kind, title: id, created_at: '2026-11-29T00:00:00Z', read_at: null, entity_type, entity_id }) as unknown as Notification;
const ROWS = [n('1', 'mention', 'site', 'a'), n('2', 'system'), n('3', 'mention', 'site', 'a'), n('4', 'system', 'task', 'b')];

describe('groupInbox', () => {
  it('none keeps one group', () => { expect(groupInbox(ROWS, 'none')).toHaveLength(1); });
  it('record groups by what the notice is about, in row order', () => {
    const g = groupInbox(ROWS, 'record');
    expect(g.map((x) => x.items.map((i) => i.id))).toEqual([['1', '3'], ['2'], ['4']]);
    expect(g[0].entity).toBe('site');
  });
  it('kind groups by category', () => { expect(groupInbox(ROWS, 'kind').map((x) => x.items.length)).toEqual([2, 2]); });
});
