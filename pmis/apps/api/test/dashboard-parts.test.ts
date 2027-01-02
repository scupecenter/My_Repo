import { describe, expect, it } from 'vitest';
import { dashboardParts, pickParts } from '../src/dashboard/dashboard.service';

describe('DB-P6 dashboard parts', () => {
  const full = { meta: 1, basis: 2, filters: 3, headline: 4, pipeline: 5, streams: 6, sla: 7, gates: 8, issues: 9, health: 10, delay: 11, regions: 12 };
  it('without parts the answer is whole', () => {
    expect(dashboardParts({})).toBeUndefined();
    expect(pickParts(full, undefined)).toBe(full);
  });
  it('with parts only the listed sections and the always-on ones come back', () => {
    const p = dashboardParts({ parts: 'headline, sla' });
    expect(Object.keys(pickParts(full, p)).sort()).toEqual(['basis', 'filters', 'headline', 'meta', 'sla']);
  });
  it('an unknown or empty part is a 422', () => {
    expect(() => dashboardParts({ parts: 'headline,nope' })).toThrow();
    expect(() => dashboardParts({ parts: ',' })).toThrow();
  });
});
