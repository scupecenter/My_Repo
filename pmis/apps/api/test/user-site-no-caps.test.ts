import { describe, expect, it } from 'vitest';
import { OPS_LIMIT_DEFAULTS, applyLimits, limit, resetLimits } from '../src/common/ops-limits';
import { resolveMentions } from '../src/db/mentions';
import { weatherForecastQuerySchema } from '../src/weather/weather.schema';

/**
 * No cap on the number of users or sites (migration 202701021237): the
 * prefill site setting defaults to 0 = no limit and stays adjustable, a
 * weather forecast may name any number of sites, and a comment may mention
 * any number of people. Pure/unit level; the SQL doors are covered by the
 * migration and the db-security cases.
 */
describe('no user/site caps (202701021237)', () => {
  it('prefill.max_sites defaults to 0 (no limit) and an admin value still applies', () => {
    resetLimits();
    expect(OPS_LIMIT_DEFAULTS['prefill.max_sites']).toBe(0);
    expect(limit('prefill.max_sites')).toBe(0);
    applyLimits({ 'prefill.max_sites': 250 }, ['prefill.max_sites']);
    expect(limit('prefill.max_sites')).toBe(250);
    resetLimits();
  });

  it('a weather forecast accepts more than 500 site ids', () => {
    const ids = Array.from({ length: 1500 }, (_, i) =>
      `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const parsed = weatherForecastQuerySchema.parse({ site_ids: ids.join(',') });
    expect(parsed.site_ids).toHaveLength(1500);
  });

  it('mentions keep every named person, past the old 20', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `user-${i}`);
    const tx = { $queryRaw: async () => [] };
    const out = await resolveMentions(tx as never, 'hello @1001 @1002', ids);
    expect(out).toHaveLength(60);
  });
});
