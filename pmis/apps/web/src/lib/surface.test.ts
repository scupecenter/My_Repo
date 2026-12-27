import { describe, expect, it } from 'vitest';
import { surfaceForPath } from './surface';

/** The two surfaces of the owned design system: executive (Dashboard/Reports), operational (Registers/Settings). */
describe('surfaceForPath', () => {
  it('dashboard and reports are executive', () => {
    expect(surfaceForPath('/dashboard')).toBe('executive');
    expect(surfaceForPath('/reports')).toBe('executive');
    expect(surfaceForPath('/reports/center')).toBe('executive');
    expect(surfaceForPath('/reports/designer/abc')).toBe('executive');
  });
  it('registers and settings are operational', () => {
    expect(surfaceForPath('/registers/procurement')).toBe('operational');
    expect(surfaceForPath('/admin/settings')).toBe('operational');
    expect(surfaceForPath('/admin/settings/client-setup/branding')).toBe('operational');
  });
  it('other screens keep the base tokens, and look-alike prefixes do not match', () => {
    expect(surfaceForPath('/my-work')).toBeUndefined();
    expect(surfaceForPath('/sites')).toBeUndefined();
    expect(surfaceForPath('/dashboardx')).toBeUndefined();
    expect(surfaceForPath('/reportsx')).toBeUndefined();
    expect(surfaceForPath('/registersx')).toBeUndefined();
  });
});
