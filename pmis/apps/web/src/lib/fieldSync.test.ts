import { describe, expect, it } from 'vitest';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { MAX_TRIES, apiSender, clearFieldSenders, registerFieldSender, requeue, syncOutbox, type SendOutcome } from './fieldSync';

const LIM = { max_queue: 5, max_photo_mb: 1 };
const photo = (snagId: string): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> => ({ kind: 'snag_photo', snagId, snagLabel: snagId, blob: new Blob(['x']), fileName: 'a.jpg' });
const submit = (snagId: string): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> => ({ kind: 'snag_submit', snagId, snagLabel: snagId });
let n = 0;
const tick = () => new Date(Date.UTC(2026, 10, 27, 10, 0, n++));

describe('field outbox limits', () => {
  it('refuses past the queue size and an oversize photo', async () => {
    const s = memoryStore();
    for (let i = 0; i < 5; i++) expect((await enqueue(s, submit(`s${i}`), LIM, tick)).ok).toBe(true);
    expect(await enqueue(s, submit('s9'), LIM, tick)).toEqual({ ok: false, reason: 'queue_full' });
    const s2 = memoryStore();
    const big = { ...photo('s1'), blob: new Blob([new Uint8Array(1024 * 1024 + 1)]) };
    expect(await enqueue(s2, big, LIM, tick)).toEqual({ ok: false, reason: 'too_large' });
  });
});

describe('field sync rules', () => {
  it('keeps the camera stamp of a photo until it is sent (MB-02)', async () => {
    const s = memoryStore();
    const stamp = { site_id: 'S1', captured_at: '2026-12-04T10:00:00Z', device_lat: 32.8, device_lon: 13.1 };
    await enqueue(s, { ...photo('a'), inAppCamera: true, stamp }, LIM, tick);
    let seen: Record<string, unknown> | undefined;
    await syncOutbox(s, async (x) => { seen = x.stamp; return { kind: 'ok' }; });
    expect(seen).toEqual(stamp);
  });

  it('sends in order and drops the photo bytes once sent', async () => {
    const s = memoryStore();
    await enqueue(s, photo('a'), LIM, tick); await enqueue(s, submit('a'), LIM, tick);
    const seen: string[] = [];
    const r = await syncOutbox(s, async (a) => { seen.push(a.kind); return { kind: 'ok' }; });
    expect(seen).toEqual(['snag_photo', 'snag_submit']);
    expect(r).toEqual({ sent: 2, attention: 0, stopped: null });
    const left = await s.list();
    expect(left.every((x) => x.state === 'done' && !x.blob)).toBe(true);
  });

  it('stops on a network failure and keeps everything waiting; goes on later', async () => {
    const s = memoryStore();
    await enqueue(s, photo('a'), LIM, tick); await enqueue(s, photo('b'), LIM, tick);
    const r = await syncOutbox(s, async () => ({ kind: 'retry' }));
    expect(r.stopped).toBe('offline');
    const l = await s.list();
    expect(l.map((x) => [x.state, x.tries])).toEqual([['waiting', 1], ['waiting', 0]]);
    const r2 = await syncOutbox(s, async () => ({ kind: 'ok' }));
    expect(r2.sent).toBe(2);
  });

  it('a refusal needs attention, keeps the server words and holds the later actions of the same snag only', async () => {
    const s = memoryStore();
    await enqueue(s, photo('a'), LIM, tick); await enqueue(s, submit('a'), LIM, tick); await enqueue(s, photo('b'), LIM, tick);
    const send = async (a: FieldAction): Promise<SendOutcome> => (a.snagId === 'a' && a.kind === 'snag_photo' ? { kind: 'refused', reason: 'file_rejected', message: 'before the snag was raised' } : { kind: 'ok' });
    const r = await syncOutbox(s, send);
    expect(r).toEqual({ sent: 1, attention: 2, stopped: null });
    const l = await s.list();
    expect(l.find((x) => x.kind === 'snag_photo' && x.snagId === 'a')).toMatchObject({ state: 'attention', reason: 'file_rejected', message: 'before the snag was raised' });
    expect(l.find((x) => x.kind === 'snag_submit')).toMatchObject({ state: 'attention', reason: 'earlier_failed' });
    expect(l.find((x) => x.snagId === 'b')).toMatchObject({ state: 'done' });
  });

  it('a sign-in required stops the run without changing the queue', async () => {
    const s = memoryStore();
    await enqueue(s, photo('a'), LIM, tick);
    const r = await syncOutbox(s, async () => ({ kind: 'auth' }));
    expect(r.stopped).toBe('auth');
    expect((await s.list())[0]).toMatchObject({ state: 'waiting', tries: 0 });
  });

  it('after the retry limit the action needs attention', async () => {
    const s = memoryStore();
    await enqueue(s, photo('a'), LIM, tick);
    for (let i = 0; i < MAX_TRIES; i++) await syncOutbox(s, async () => ({ kind: 'retry' }));
    expect((await s.list())[0]).toMatchObject({ state: 'attention', reason: 'retries_exhausted' });
  });

  it('a requeue takes an action that needs attention back to waiting with no tries spent, and a sync sends it', async () => {
    const s = memoryStore();
    await enqueue(s, photo('a'), LIM, tick);
    for (let i = 0; i < MAX_TRIES; i++) await syncOutbox(s, async () => ({ kind: 'retry' }));
    const a = (await s.list())[0]!;
    expect(a).toMatchObject({ state: 'attention', reason: 'retries_exhausted', tries: MAX_TRIES });
    await requeue(s, a);
    const back = (await s.list())[0]!;
    expect(back).toMatchObject({ id: a.id, state: 'waiting', tries: 0 });
    expect(back.reason).toBeUndefined();
    expect(back.message).toBeUndefined();
    const r = await syncOutbox(s, async () => ({ kind: 'ok' }));
    expect(r.sent).toBe(1);
    expect((await s.list())[0]).toMatchObject({ state: 'done' });
  });
  it('a submit the server already has is done with a note, not an error', async () => {
    const s = memoryStore();
    await enqueue(s, submit('a'), LIM, tick);
    const r = await syncOutbox(s, async () => ({ kind: 'skip', note: 'in_review' }));
    expect(r.sent).toBe(1);
    expect((await s.list())[0]).toMatchObject({ state: 'done', message: 'in_review' });
  });
});

import { snapshotFresh } from './fieldOutbox';
describe('field snapshots', () => {
  it('keep a read for the cache hours of the setting and no longer', async () => {
    const s = memoryStore();
    await s.putSnapshot('my-tasks', { items: [] }, new Date('2026-11-27T08:00:00Z'));
    const snap = await s.getSnapshot('my-tasks');
    expect(snapshotFresh(snap, 24, new Date('2026-11-28T07:59:00Z'))).toBe(true);
    expect(snapshotFresh(snap, 24, new Date('2026-11-28T08:01:00Z'))).toBe(false);
    expect(snapshotFresh(null, 24)).toBe(false);
    await s.clear();
    expect(await s.getSnapshot('my-tasks')).toBeNull();
  });

  it('sends a warehouse note once, as its own group, and a refused note does not hold a snag action (ENG-6)', async () => {
    const s = memoryStore();
    const note: Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> = { kind: 'wh_movement', snagId: 'wh-1', snagLabel: 'TE_DN S1', movement: { record_type: 'te_dn', site_id: 's1', lines: [{ item_id: 'i1', qty: 2 }] } };
    await enqueue(s, note, LIM, tick); await enqueue(s, submit('a'), LIM, tick);
    const seen: string[] = [];
    const r = await syncOutbox(s, async (a) => { seen.push(a.kind); return a.kind === 'wh_movement' ? { kind: 'refused', reason: 'forbidden', message: 'no' } : { kind: 'ok' }; });
    expect(seen).toEqual(['wh_movement', 'snag_submit']);
    expect(r).toEqual({ sent: 1, attention: 1, stopped: null });
    expect((await s.list()).map((x) => x.state)).toEqual(['attention', 'done']);
  });
});

describe('field outbox, other kinds (WH-5)', () => {
  const other = (groupId: string, kind = 'wh_note'): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> => ({ kind, groupId, label: groupId, payload: { n: 1 } });
  it('orders and blocks by group, not by snag', async () => {
    const s = memoryStore();
    await enqueue(s, other('item-1'), LIM, tick); await enqueue(s, other('item-1'), LIM, tick); await enqueue(s, other('item-2'), LIM, tick);
    let i = 0;
    const r = await syncOutbox(s, async () => (i++ === 0 ? { kind: 'refused', reason: 'conflict', message: 'no' } : { kind: 'ok' }));
    expect(r).toEqual({ sent: 1, attention: 2, stopped: null });
    const st = (await s.list()).map((a) => `${a.groupId}:${a.state}:${a.reason ?? ''}`);
    expect(st).toEqual(['item-1:attention:conflict', 'item-1:attention:earlier_failed', 'item-2:done:']);
  });
  it('sends a registered kind through its sender and refuses an unknown one for the person to decide', async () => {
    clearFieldSenders();
    const s = memoryStore();
    const a = (await enqueue(s, other('g'), LIM, tick)) as { ok: true; action: FieldAction };
    expect(await apiSender(a.action)).toEqual({ kind: 'refused', reason: 'unknown_kind', message: 'wh_note' });
    registerFieldSender('wh_note', async () => ({ kind: 'ok' }));
    expect(await apiSender(a.action)).toEqual({ kind: 'ok' });
    registerFieldSender('wh_note', async () => { throw new Error('offline'); });
    expect(await apiSender(a.action)).toEqual({ kind: 'retry' });
    clearFieldSenders();
  });
});

describe('field outbox, other kinds (WH-5)', () => {
  const other = (groupId: string, kind = 'wh_note'): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> => ({ kind, groupId, label: groupId, payload: { n: 1 } });
  it('orders and blocks by group, not by snag', async () => {
    const s = memoryStore();
    await enqueue(s, other('item-1'), LIM, tick); await enqueue(s, other('item-1'), LIM, tick); await enqueue(s, other('item-2'), LIM, tick);
    let i = 0;
    const r = await syncOutbox(s, async () => (i++ === 0 ? { kind: 'refused', reason: 'conflict', message: 'no' } : { kind: 'ok' }));
    expect(r).toEqual({ sent: 1, attention: 2, stopped: null });
    const st = (await s.list()).map((a) => `${a.groupId}:${a.state}:${a.reason ?? ''}`);
    expect(st).toEqual(['item-1:attention:conflict', 'item-1:attention:earlier_failed', 'item-2:done:']);
  });
  it('sends a registered kind through its sender and refuses an unknown one for the person to decide', async () => {
    clearFieldSenders();
    const s = memoryStore();
    const a = (await enqueue(s, other('g'), LIM, tick)) as { ok: true; action: FieldAction };
    expect(await apiSender(a.action)).toEqual({ kind: 'refused', reason: 'unknown_kind', message: 'wh_note' });
    registerFieldSender('wh_note', async () => ({ kind: 'ok' }));
    expect(await apiSender(a.action)).toEqual({ kind: 'ok' });
    registerFieldSender('wh_note', async () => { throw new Error('offline'); });
    expect(await apiSender(a.action)).toEqual({ kind: 'retry' });
    clearFieldSenders();
  });
});
