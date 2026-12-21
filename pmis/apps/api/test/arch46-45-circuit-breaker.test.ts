import { describe, expect, it } from 'vitest';
import { breakerAllow, breakerRecord, newBreaker } from '../src/integrations/circuit-breaker';
describe('ARCH46-45 circuit breaker', () => {
  it('opens at threshold, blocks, half-opens one probe, closes on success', () => {
    let b = newBreaker();
    for (let i = 0; i < 5; i++) b = breakerRecord(b, false, 0);
    expect(b.state).toBe('open');
    expect(breakerAllow(b, 1000).allow).toBe(false);
    const probe = breakerAllow(b, 301_000);
    expect(probe.allow).toBe(true); expect(probe.next.state).toBe('half_open');
    expect(breakerRecord(probe.next, true, 302_000).state).toBe('closed');
  });
  it('failed probe re-opens; success resets the count', () => {
    let b = breakerRecord(newBreaker(), false, 0);
    b = breakerRecord(b, true, 1); expect(b.failures).toBe(0);
    const open = { state: 'half_open' as const, failures: 5, nextProbeAt: null };
    expect(breakerRecord(open, false, 10).state).toBe('open');
  });
});
