import { describe, expect, it } from 'vitest';
import { evmAnalysis, varianceBreach } from '../src/pmo-baseline/pmo-evm.rules';

describe('EVM control accounts (9923)', () => {
  const input = { bac: 1000, pv: 500, ev: 400, ac: 500 };
  it('computes variances, indices and forecasts', () => {
    const a = evmAnalysis(input, 'cpi_spi');
    expect(a.cost_variance).toBe(-100);
    expect(a.schedule_variance).toBe(-100);
    expect(a.cpi).toBe(0.8);
    expect(a.spi).toBe(0.8);
    expect(a.estimate_at_completion).toBeCloseTo(1437.5, 1);
    expect(a.variance_at_completion).toBeCloseTo(-437.5, 1);
    expect(a.tcpi_bac).toBeCloseTo(1.2, 4);
    expect(evmAnalysis(input, 'budget_rate').estimate_at_completion).toBe(1100);
    expect(evmAnalysis({ ...input, bottomUpEtc: 700 }, 'bottom_up').estimate_at_completion).toBe(1200);
  });
  it('never divides by zero into a misleading number', () => {
    const a = evmAnalysis({ bac: 0, pv: 0, ev: 0, ac: 0 });
    expect(a.cpi).toBeNull();
    expect(a.estimate_at_completion).toBeNull();
  });
  it('flags a variance breach beyond the threshold', () => {
    expect(varianceBreach(input, 10)).toBe(true);
    expect(varianceBreach({ bac: 1000, pv: 500, ev: 490, ac: 495 }, 10)).toBe(false);
  });
});
