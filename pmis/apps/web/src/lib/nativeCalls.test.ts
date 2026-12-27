import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  endNativeCall, nativeCallUuid, onNativeCallAction, onNativeCallVoipToken, onNativeCallWake,
  reportIncomingNativeCall, reportNativeCallConnected,
  setNativeCallHeld, setNativeCallMuted, setNativeCallsPluginForTest, startOutgoingNativeCall,
  type NativeCallsPlugin,
} from './nativeCalls';

const CALL = '123e4567-e89b-42d3-a456-426614174000';
const UUID = '123e4567-e89b-52d3-a456-426614174000';

function mockPlugin(): NativeCallsPlugin & { calls: string[] } {
  const calls: string[] = [];
  const rec = (name: string) => async (opts: unknown) => { calls.push(`${name}:${JSON.stringify(opts)}`); };
  return {
    calls,
    reportIncomingCall: rec('incoming'),
    startOutgoingCall: rec('outgoing'),
    reportConnected: rec('connected'),
    endCall: rec('end'),
    setMuted: rec('muted'),
    setHeld: rec('held'),
    addListener: vi.fn(async () => ({ remove: async () => undefined })),
  } as NativeCallsPlugin & { calls: string[] };
}

afterEach(() => setNativeCallsPluginForTest(null));

describe('nativeCalls bridge (CallKit / ConnectionService)', () => {
  it('reports unsupported on the web, so the in-page call UI is unchanged', async () => {
    const r = await reportIncomingNativeCall({ callId: CALL, uuid: UUID, displayName: 'Alice', video: false });
    expect(r.supported).toBe(false);
    if (!r.supported) expect(r.reason).toBe('web');
  });

  it('refuses a non-UUID call id before it reaches the system UI', async () => {
    const p = mockPlugin();
    setNativeCallsPluginForTest(p);
    const r = await reportIncomingNativeCall({ callId: 'x', uuid: UUID, displayName: 'Alice', video: false });
    expect(r.supported).toBe(false);
    expect(p.calls).toEqual([]);
  });

  it('drives the full lifecycle through the mock plugin', async () => {
    const p = mockPlugin();
    setNativeCallsPluginForTest(p);
    expect((await reportIncomingNativeCall({ callId: CALL, uuid: UUID, displayName: '', video: true })).supported).toBe(true);
    expect((await startOutgoingNativeCall({ callId: CALL, uuid: UUID, displayName: 'Bob', video: false })).supported).toBe(true);
    expect((await reportNativeCallConnected(UUID)).supported).toBe(true);
    expect((await setNativeCallMuted(UUID, true)).supported).toBe(true);
    expect((await setNativeCallHeld(UUID, true)).supported).toBe(true);
    expect((await endNativeCall(UUID, 'ended')).supported).toBe(true);
    expect(p.calls.map((c) => c.split(':')[0])).toEqual(['incoming', 'outgoing', 'connected', 'muted', 'held', 'end']);
    // The generic label replaces an empty caller name; no wake content is forwarded.
    expect(p.calls[0]).toContain('Connect call');
  });

  it('a plugin failure is reported, never thrown into the call screen', async () => {
    const p = mockPlugin();
    p.endCall = async () => { throw new Error('boom'); };
    setNativeCallsPluginForTest(p);
    const r = await endNativeCall(UUID, 'failed');
    expect(r.supported).toBe(false);
    if (!r.supported) expect(r.reason).toBe('plugin-error');
  });

  it('action listener is a no-op on the web and wired on native', async () => {
    const web = await onNativeCallAction(() => undefined);
    expect(web.supported).toBe(false);
    await web.remove();
    const p = mockPlugin();
    setNativeCallsPluginForTest(p);
    const native = await onNativeCallAction(() => undefined);
    expect(native.supported).toBe(true);
    await native.remove();
  });

  it('derives the stable system-call UUID from the call id', () => {
    expect(nativeCallUuid(CALL)).toBe(UUID);
  });

  it('wake and VoIP token listeners validate before reaching the shell', async () => {
    const listeners = new Map<string, (e: never) => void>();
    const p = mockPlugin();
    p.addListener = (async (event: string, cb: (e: never) => void) => {
      listeners.set(event, cb);
      return { remove: async () => undefined };
    }) as NativeCallsPlugin['addListener'];
    setNativeCallsPluginForTest(p);
    const wakes: string[] = [];
    const tokens: string[] = [];
    await onNativeCallWake((id) => wakes.push(id));
    await onNativeCallVoipToken((t) => tokens.push(t));
    listeners.get('nativeCallWake')!({ call_id: CALL, route_id: `connect/calls/${CALL}` } as never);
    listeners.get('nativeCallWake')!({ call_id: CALL, route_id: 'connect/calls/other' } as never);
    listeners.get('nativeCallVoipToken')!({ token: 'ab'.repeat(32) } as never);
    listeners.get('nativeCallVoipToken')!({ token: 'not-a-token' } as never);
    expect(wakes).toEqual([CALL]);
    expect(tokens).toEqual(['ab'.repeat(32)]);
  });
});
