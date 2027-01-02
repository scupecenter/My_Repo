import { describe, expect, it } from 'vitest';
import { mobileScheduleSummary } from './schedule.js';

describe('mobile schedule summary', () => {
  it('shapes links and runs without tokens or payloads', () => {
    const s = mobileScheduleSummary({
      total: 12, runs_total: 3, next_offset: null,
      runs: [{ provider: 'p6', project_key: 'PRJ1', direction: 'inbound',
               status: 'failed', received_at: '2026-12-27T00:00:00Z', dedupe_key: 'secret-ish' }],
    });
    expect(s.linksTotal).toBe(12);
    expect(s.failedRuns).toBe(1);
    expect(s.lastRun?.provider).toBe('p6');
    expect(JSON.stringify(s)).not.toContain('secret-ish');
  });
  it('junk input is safe', () => {
    expect(mobileScheduleSummary(null).linksTotal).toBe(0);
    expect(mobileScheduleSummary(null).lastRun).toBeNull();
  });
});
