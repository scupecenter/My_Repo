import { describe, expect, it } from 'vitest';
import { callAskBridge } from '../src/ask/ask-bridge';

// The Connect Ask bridge call site is guarded: the queued question never
// depends on the AI engine carrier having merged.

describe('callAskBridge (guarded Connect -> AI engine call)', () => {
  it('reports written:false ai_engine_not_merged while the engine door is absent', async () => {
    expect(await callAskBridge(async () => null, 't-1', 'open incidents?')).toEqual({ written: false, reason: 'ai_engine_not_merged' });
  });

  it('passes a written answer and its message id through', async () => {
    const r = await callAskBridge(async () => async (b) => ({ written: true, id: `ans-${b.thread_id}` }), 't-2', 'how many?');
    expect(r).toEqual({ written: true, id: 'ans-t-2' });
  });

  it('passes the engine guarded reasons through (no_citations / surface not merged)', async () => {
    expect(await callAskBridge(async () => async () => ({ written: false, reason: 'no_citations' }), 't-3', 'q'))
      .toEqual({ written: false, reason: 'no_citations' });
    expect(await callAskBridge(async () => async () => ({ written: false, reason: 'connect_ask_surface_not_merged' }), 't-3', 'q'))
      .toEqual({ written: false, reason: 'connect_ask_surface_not_merged' });
  });

  it('never throws: a failing loader or bridge is written:false bridge_unavailable', async () => {
    expect(await callAskBridge(async () => { throw new Error('no module'); }, 't-4', 'q'))
      .toEqual({ written: false, reason: 'bridge_unavailable' });
    expect(await callAskBridge(async () => async () => { throw new Error('engine off'); }, 't-4', 'q'))
      .toEqual({ written: false, reason: 'bridge_unavailable' });
  });

  it('does not call the bridge for a question over the engine cap', async () => {
    let called = false;
    const r = await callAskBridge(async () => async () => { called = true; return { written: true }; }, 't-5', 'x'.repeat(2001));
    expect(r).toEqual({ written: false, reason: 'question_too_long_for_bridge' });
    expect(called).toBe(false);
  });
});
