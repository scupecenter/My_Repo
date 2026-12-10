import { describe, expect, it } from 'vitest';
import { activeRoleIds, roleViewFor } from './roleViews';

describe('role default views (V-6)', () => {
  const items = [
    { role_id: 'r1', screen_key: 'my-work', view_id: 'v1' },
    { role_id: 'r2', screen_key: 'my-work', view_id: 'v2' },
    { role_id: 'r2', screen_key: 'approvals', view_id: 'v3' },
  ];
  it('picks the first entry of a role the person holds, for that screen, when the view is visible', () => {
    expect(roleViewFor(items, 'my-work', ['r2'], ['v1', 'v2'])).toBe('v2');
    expect(roleViewFor(items, 'my-work', ['r1', 'r2'], ['v1', 'v2'])).toBe('v1');
    expect(roleViewFor(items, 'approvals', ['r2'], ['v3'])).toBe('v3');
  });
  it('gives nothing when the role is not held, the screen differs or the view is not visible to the person', () => {
    expect(roleViewFor(items, 'my-work', ['r9'], ['v1', 'v2'])).toBeNull();
    expect(roleViewFor(items, 'site-tasks', ['r2'], ['v2'])).toBeNull();
    expect(roleViewFor(items, 'my-work', ['r2'], ['v1'])).toBeNull();
    expect(roleViewFor(undefined, 'my-work', ['r2'], ['v2'])).toBeNull();
  });
  it('counts only the assignments that are in force', () => {
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(activeRoleIds([
      { role: { id: 'a' }, valid_from: '2026-01-01T00:00:00Z', valid_to: null },
      { role: { id: 'b' }, valid_from: '2026-01-01T00:00:00Z', valid_to: '2026-06-01T00:00:00Z' },
      { role: { id: 'c' }, valid_from: '2027-01-01T00:00:00Z' },
    ], now)).toEqual(['a']);
  });
});
