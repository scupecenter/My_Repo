import { describe, expect, it } from 'vitest';
import { parseSse, queryKeysFor } from './live';

describe('UX-7 live updates (client)', () => {
  it('reads events from a stream in pieces and ignores heartbeats', () => {
    const a = parseSse('retry: 5000\n\n: hb\n\nevent: ready\ndata: {}\n\nevent: change\ndata: {"kind":"task","id":"t1","by":null,"at":"x"}\n\nevent: cha');
    expect(a.events.map((e) => e.event)).toEqual(['ready', 'change']);
    expect(a.rest).toBe('event: cha');
    const b = parseSse(a.rest + 'nge\ndata: {"id":"2"}\n\n');
    expect(b.events).toEqual([{ event: 'change', data: '{"id":"2"}' }]);
    expect(b.rest).toBe('');
  });
  it('maps an event to the queries it makes stale, by id and register key only', () => {
    expect(queryKeysFor({ kind: 'record', key: 'procurement', id: 'r1', by: null, at: '' })).toEqual(expect.arrayContaining([['register-record', 'procurement', 'r1'], ['register-records', 'procurement']]));
    expect(queryKeysFor({ kind: 'task', id: 't1', by: null, at: '' })).toEqual(expect.arrayContaining([['task', 't1']]));
    expect(queryKeysFor({ kind: 'presence', entity: 'record', key: 'k', id: 'r1', by: null, at: '' })).toEqual([['edit-presence', 'record', 'r1']]);
    expect(queryKeysFor({ kind: 'record', id: 'r1', by: null, at: '' })).toEqual([]);
  });
});
