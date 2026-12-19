import { afterEach, describe, expect, it } from 'vitest';
import { loadingPolish, setLoadingPolish } from './loadingPolish';

/** 0.15.2040: each part of the polish has its own switch under the master; the count-up length is configurable (subtle halves it). */
describe('loadingPolish', () => {
  afterEach(() => setLoadingPolish(null));
  it('defaults: everything on, 600 ms, shimmer', () => {
    setLoadingPolish(null);
    expect(loadingPolish()).toMatchObject({ enabled: true, countUp: true, skeleton: true, charts: true, subtle: false, countUpMs: 600, shimmer: true });
  });
  it('each switch is separate and the master turns all three off', () => {
    setLoadingPolish({ charts: false });
    expect(loadingPolish()).toMatchObject({ countUp: true, skeleton: true, charts: false });
    setLoadingPolish({ enabled: false });
    expect(loadingPolish()).toMatchObject({ countUp: false, skeleton: false, charts: false, shimmer: false });
  });
  it('the length is clamped and subtle uses half of it', () => {
    setLoadingPolish({ count_up_ms: 900 });
    expect(loadingPolish().countUpMs).toBe(900);
    setLoadingPolish({ count_up_ms: 900, level: 'subtle' });
    expect(loadingPolish().countUpMs).toBe(450);
    setLoadingPolish({ count_up_ms: 99999 });
    expect(loadingPolish().countUpMs).toBe(2000);
  });
});
