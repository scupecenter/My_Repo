import { describe, expect, it } from 'vitest';
import { screenPath, viewLanding, viewLinkPath } from './viewLink';

describe('shareable saved-view link (LNK-4-CRIT)', () => {
  it('builds the /views/<id> link and encodes the id', () => {
    expect(viewLinkPath('abc-123')).toBe('/views/abc-123');
    expect(viewLinkPath('a/b')).toBe('/views/a%2Fb');
  });
  it('maps standalone screens and register/site-master patterns to their routes', () => {
    expect(screenPath('sites')).toBe('/sites');
    expect(screenPath('register-assets')).toBe('/registers/assets');
    expect(screenPath('site-master-towers')).toBe('/sites');
    expect(screenPath('daily-plan')).toBe('/my-work/daily-plan');
  });
  it('refuses screens with no standalone route instead of guessing one', () => {
    expect(screenPath('site-tasks')).toBeNull();
    expect(screenPath('register-')).toBeNull();
    expect(screenPath('')).toBeNull();
  });
  it('lands on the screen with view_id applied', () => {
    expect(viewLanding('sites', 'v1')).toBe('/sites?view_id=v1');
    expect(viewLanding('site-tasks', 'v1')).toBeNull();
  });
});
