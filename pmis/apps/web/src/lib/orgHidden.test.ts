import { describe, expect, it } from 'vitest';
import { withOrgHidden } from './sidebarPrefs';

describe('withOrgHidden (the menu hidden for everyone, 0994)', () => {
  it('adds the organization list to the personal one, without repeats, and never hides the dashboard', () => {
    expect(withOrgHidden({ hidden: ['inbox'] }, ['logs.mail', 'inbox', 'dashboard']).hidden).toEqual(['inbox', 'logs.mail']);
    expect(withOrgHidden({}, ['recycle_bin']).hidden).toEqual(['recycle_bin']);
  });
  it('returns the personal choice unchanged when nothing is hidden for everyone', () => {
    const p = { hidden: ['inbox'], order: ['workload'] };
    expect(withOrgHidden(p, undefined)).toBe(p);
    expect(withOrgHidden(p, [])).toBe(p);
  });
});
