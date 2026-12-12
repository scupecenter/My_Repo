import { describe, expect, it } from 'vitest';
import { callAskBridge } from '../src/connect-ask/connect-ask-bridge';
import type { AuthContext } from '../src/auth/auth.types';
const auth = { user: { id: 'u-1' } } as unknown as AuthContext;

// The Connect Ask bridge call site is guarded: the queued question never
// depends on the Ask module carrier having merged.

describe('callAskBridge (guarded Connect surface -> Ask module call)', () => {
  it('reports written:false ask_module_not_merged while the Ask module is absent', async () => {
    expect(await callAskBridge(async () => null, auth, 't-1', 'open incidents?')).toEqual({ written: false, reason: 'ask_module_not_merged' });
  });

  it('passes a written answer and its message id through', async () => {
    const r = await callAskBridge(async () => async (_a, b) => ({ written: true, id: `ans-${b.thread_id}` }), auth, 't-2', 'how many?');
    expect(r).toEqual({ written: true, id: 'ans-t-2' });
  });

  it('passes the Ask module guarded reasons through (no_citations / surface not merged)', async () => {
    expect(await callAskBridge(async () => async () => ({ written: false, reason: 'no_citations' }), auth, 't-3', 'q'))
      .toEqual({ written: false, reason: 'no_citations' });
    expect(await callAskBridge(async () => async () => ({ written: false, reason: 'connect_ask_surface_not_merged' }), auth, 't-3', 'q'))
      .toEqual({ written: false, reason: 'connect_ask_surface_not_merged' });
  });

  it('never throws: a failing loader or bridge is written:false bridge_unavailable', async () => {
    expect(await callAskBridge(async () => { throw new Error('no module'); }, auth, 't-4', 'q'))
      .toEqual({ written: false, reason: 'bridge_unavailable' });
    expect(await callAskBridge(async () => async () => { throw new Error('ask off'); }, auth, 't-4', 'q'))
      .toEqual({ written: false, reason: 'bridge_unavailable' });
  });

  it('does not call the bridge for a question over the engine cap', async () => {
    let called = false;
    const r = await callAskBridge(async () => async () => { called = true; return { written: true }; }, auth, 't-5', 'x'.repeat(2001));
    expect(r).toEqual({ written: false, reason: 'question_too_long_for_bridge' });
    expect(called).toBe(false);
  });
});
