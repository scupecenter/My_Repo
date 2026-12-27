import { describe, expect, it } from 'vitest';
import { mobileObservabilitySummary, nextTracesCursor } from './observability.js';

describe('mobile observability summary', () => {
  it('shapes SLO state and never carries endpoint or secret', () => {
    const s = mobileObservabilitySummary({
      settings: { enabled: true, exporter: { enabled: true, endpoint: 'https://collector:4318' } },
      counts: { slo_open_alerts: 1 },
      slo: [{ key: 'availability', state: 'breached', value: 98.1, target_percent: 99.9,
              burn_rate_fast: 19, burn_rate_slow: 4 }],
    });
    expect(s.worstState).toBe('breached');
    expect(s.openAlerts).toBe(1);
    expect(JSON.stringify(s)).not.toContain('collector');
  });
  it('disabled flag wins and junk input is safe', () => {
    expect(mobileObservabilitySummary(null).worstState).toBe('disabled');
    expect(nextTracesCursor({ next_cursor: '2026-12-27T00:00:00Z' })).toBe('2026-12-27T00:00:00Z');
    expect(nextTracesCursor({ next_cursor: null })).toBeNull();
  });
});
