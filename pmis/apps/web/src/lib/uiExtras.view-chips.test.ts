import { beforeEach, describe, expect, it } from 'vitest';
import { UI_EXTRAS, getExtra, setExtra } from './uiExtras';

/** The "view_chips" display option is listed in the interface options (Settings > Screens > Interface > On this device), has its default, can be switched both ways, and leaves the other options as they were. */
describe('ui extra view_chips', () => {
  beforeEach(() => { localStorage.clear(); });
  it('is a listed option with its default and does not change the older options', () => {
    expect(UI_EXTRAS).toContain('view_chips');
    expect(getExtra('view_chips')).toBe(false);
    expect(getExtra('copy_link')).toBe(true);
  });
  it('switches on and off for the person', () => {
    setExtra('view_chips', true);
    expect(getExtra('view_chips')).toBe(true);
    setExtra('view_chips', false);
    expect(getExtra('view_chips')).toBe(false);
  });
});
