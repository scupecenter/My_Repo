import { describe, expect, it } from 'vitest';
import { DASH_ROLE_VIEWS_SEED } from '@/api/dashRoleViews';

describe('DashRoleViewsSettings seed', () => {
  it('ships off with the four default roles', () => {
    expect(DASH_ROLE_VIEWS_SEED.enabled).toBe(false);
    expect(Object.keys(DASH_ROLE_VIEWS_SEED.roles)).toEqual(['MANAGEMENT', 'PM', 'CW_TL', 'TE_TL']);
    expect(DASH_ROLE_VIEWS_SEED.roles.PM?.tabs).toEqual(['pmo']);
  });
});
