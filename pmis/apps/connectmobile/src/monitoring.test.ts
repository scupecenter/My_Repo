import { describe, expect, it } from 'vitest';
import { mobileMonitoringSummary, nextDeliveriesCursor } from './monitoring.js';

describe('mobile monitoring summary', () => {
  it('shapes providers and deliveries without URLs or secrets', () => {
    const s = mobileMonitoringSummary({
      enabled: true, dead_letter_count: 2,
      state: { consecutive_failures: 3 },
      recent: [{ delivery_state: 'dead_letter' }],
      providers: [{ provider: 'pagerduty', enabled: true, secret_configured: true,
                    base_url: 'https://events.pagerduty.com' }],
    });
    expect(s.consecutiveFailures).toBe(3);
    expect(s.providers[0]?.secretConfigured).toBe(true);
    expect(JSON.stringify(s)).not.toContain('pagerduty.com');
  });
  it('junk input is safe', () => {
    expect(mobileMonitoringSummary(null).enabled).toBe(false);
    expect(nextDeliveriesCursor({ next_cursor: null })).toBeNull();
  });
});
