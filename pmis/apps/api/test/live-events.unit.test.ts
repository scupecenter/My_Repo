import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveTarget } from '../src/live/live-events.interceptor';
import { COALESCE_MS, LiveEventsService, MAX_SUBSCRIBERS, type LiveEvent } from '../src/live/live-events.service';
import type { AuthContext } from '../src/auth/auth.types';

const auth = (id: string) => ({ user: { id } }) as unknown as AuthContext;
const ID = '0b1f3c5e-1111-4222-8333-944455556666';
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('UX-7 live events (ids only, visibility checked per person)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends an event only to people whose visibility probe says yes, and never carries more than ids', async () => {
    const svc = new LiveEventsService();
    const seenA: LiveEvent[] = []; const seenB: LiveEvent[] = [];
    svc.subscribe(auth('a'), (e) => seenA.push(e), async () => true);
    svc.subscribe(auth('b'), (e) => seenB.push(e), async () => false);
    svc.publish({ kind: 'record', key: 'procurement', id: ID, by: 'a' });
    await flush();
    expect(seenA).toHaveLength(1);
    expect(seenB).toHaveLength(0);
    expect(Object.keys(seenA[0]!).sort()).toEqual(['at', 'by', 'id', 'key', 'kind']);
  });

  it('asks the probe per person and per event, so a person who lost the right stops receiving', async () => {
    const svc = new LiveEventsService();
    const got: LiveEvent[] = []; let allowed = true;
    svc.subscribe(auth('a'), (e) => got.push(e), async () => allowed);
    svc.publish({ kind: 'task', id: ID, by: null });
    await flush();
    allowed = false;
    vi.advanceTimersByTime(COALESCE_MS + 1);
    svc.publish({ kind: 'task', id: ID, by: null });
    await flush();
    expect(got).toHaveLength(1);
  });

  it('sends a burst for the same row once, a failing probe sends nothing, and an ended stream gets nothing', async () => {
    const svc = new LiveEventsService();
    const got: LiveEvent[] = [];
    const end = svc.subscribe(auth('a'), (e) => got.push(e), async () => true)!;
    svc.subscribe(auth('b'), () => { throw new Error('never'); }, async () => { throw new Error('probe failed'); });
    svc.publish({ kind: 'record', key: 'k', id: ID, by: null });
    svc.publish({ kind: 'record', key: 'k', id: ID, by: null });
    await flush();
    expect(got).toHaveLength(1);
    end();
    vi.advanceTimersByTime(COALESCE_MS + 1);
    svc.publish({ kind: 'record', key: 'k', id: ID, by: null });
    await flush();
    expect(got).toHaveLength(1);
    expect(svc.size).toBe(1);
  });

  it('refuses a new stream at the limit', () => {
    const svc = new LiveEventsService();
    for (let i = 0; i < MAX_SUBSCRIBERS; i++) expect(svc.subscribe(auth(String(i)), () => undefined, async () => true)).not.toBeNull();
    expect(svc.subscribe(auth('x'), () => undefined, async () => true)).toBeNull();
  });

  it('reads what changed from the address of a successful write only', () => {
    expect(liveTarget('PATCH', `/api/v1/registers/procurement/records/${ID}`, {})).toEqual({ kind: 'record', key: 'procurement', id: ID });
    expect(liveTarget('POST', `/api/v1/registers/procurement/records/${ID}/submit`, {})).toEqual({ kind: 'record', key: 'procurement', id: ID });
    expect(liveTarget('POST', '/api/v1/registers/procurement/records', { id: ID })).toEqual({ kind: 'record', key: 'procurement', id: ID });
    expect(liveTarget('POST', `/api/v1/tasks/${ID}/submit?x=1`, {})).toEqual({ kind: 'task', id: ID });
    expect(liveTarget('GET', `/api/v1/registers/procurement/records/${ID}`, {})).toBeNull();
    expect(liveTarget('POST', '/api/v1/registers/procurement/records', { id: 'not-an-id' })).toBeNull();
    expect(liveTarget('POST', '/api/v1/settings/pm-schedules', {})).toBeNull();
  });
});
