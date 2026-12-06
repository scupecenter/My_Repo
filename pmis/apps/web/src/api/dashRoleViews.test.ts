import { describe, expect, it } from 'vitest';
import { applyRoleHidden, DASH_ROLE_VIEWS_SEED, roleViewHidden, roleViewTabs, type UiDashRoleViews } from './dashRoleViews';

const on: UiDashRoleViews = { ...DASH_ROLE_VIEWS_SEED, enabled: true, roles: { ...DASH_ROLE_VIEWS_SEED.roles, PM: { tabs: ['pmo'], hidden: { pmo: ['a', 'b'] } }, X: { tabs: ['pmo', 'te'], hidden: { pmo: ['b', 'c'] } } } };
const all = ['pmo', 'cw', 'te'] as const;

describe('per-role dashboard views', () => {
  it('is off by default, so nothing changes', () => {
    expect(roleViewTabs(DASH_ROLE_VIEWS_SEED, ['PM'], all)).toEqual(['pmo', 'cw', 'te']);
    expect(roleViewHidden(DASH_ROLE_VIEWS_SEED, ['PM'], 'pmo')).toEqual([]);
  });
  it('narrows the tabs to the role and never widens them', () => {
    expect(roleViewTabs(on, ['CW_TL'], all)).toEqual(['cw']);
    expect(roleViewTabs(on, ['MANAGEMENT'], all)).toEqual(['pmo', 'cw', 'te']);
    expect(roleViewTabs(on, ['MANAGEMENT'], ['pmo'])).toEqual(['pmo']);
    expect(roleViewTabs(on, ['TE_TL'], ['pmo'])).toEqual(['pmo']);
  });
  it('several roles show the union, and a role with no entry shows everything', () => {
    expect(roleViewTabs(on, ['PM', 'TE_TL'], all)).toEqual(['pmo', 'te']);
    expect(roleViewTabs(on, ['PM', 'OTHER'], all)).toEqual(['pmo', 'cw', 'te']);
    expect(roleViewTabs(on, [], all)).toEqual(['pmo', 'cw', 'te']);
  });
  it('a card is hidden only when every held role hides it', () => {
    expect(roleViewHidden(on, ['PM'], 'pmo')).toEqual(['a', 'b']);
    expect(roleViewHidden(on, ['PM', 'X'], 'pmo')).toEqual(['b']);
    expect(roleViewHidden(on, ['PM', 'MANAGEMENT'], 'pmo')).toEqual([]);
  });
  it('the own saved layout wins', () => {
    const own = { order: ['a'], hidden: [] };
    expect(applyRoleHidden(own, true, ['a'])).toBe(own);
    expect(applyRoleHidden(own, false, ['a'])?.hidden).toEqual(['a']);
    expect(applyRoleHidden(undefined, false, [])).toBeUndefined();
  });
});
