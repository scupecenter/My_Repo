import { describe, expect, it } from 'vitest';
import { explainAccess } from './accessExplain';

const P = [{ id: 'p1', grants: [{ module_key: 'sites', action: 'view' }] }];
const A = (o: object = {}) => ({ is_active_now: true, region_ids: [1] as 'all' | number[], module_keys: ['sites'] as 'all' | string[], profile_ids: ['p1'], ...o });
describe('explainAccess', () => {
  it('names the first thing that stops access', () => {
    expect(explainAccess([], 'sites', 1, P)).toBe('no_assignment');
    expect(explainAccess([A({ is_active_now: false })], 'sites', 1, P)).toBe('ended');
    expect(explainAccess([A()], 'quality', 1, P)).toBe('module_not_in_assignment');
    expect(explainAccess([A()], 'sites', 2, P)).toBe('region_not_in_assignment');
    expect(explainAccess([A()], 'sites', 1, [{ id: 'p1', grants: [] }])).toBe('profile_lacks_grant');
    expect(explainAccess([A({ profile_ids: [] })], 'sites', 1, P)).toBe('profile_unknown');
    expect(explainAccess([A()], 'sites', 1, P)).toBe('ok');
    expect(explainAccess([A({ region_ids: 'all', module_keys: 'all' })], 'sites', 9, P)).toBe('ok');
  });
});
