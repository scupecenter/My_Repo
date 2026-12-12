import { beforeEach, describe, expect, it } from 'vitest';
import { UI_EXTRAS, getExtra, setExtra } from './uiExtras';

/** The "view_chips" display option is a new option: it is listed in the interface options, is OFF until a person switches it on, can be switched back off, and leaves the older options on. */
describe('ui extra view_chips', () => {
  beforeEach(() => { localStorage.clear(); });
  it('is a listed option that is off by default and does not turn the older options off', () => {
    expect(UI_EXTRAS).toContain('view_chips');
    expect(getExtra('view_chips')).toBe(false);
    expect(getExtra('copy_link')).toBe(true);
  });
  it('turns on and off for the person', () => {
    setExtra('view_chips', true);
    expect(getExtra('view_chips')).toBe(true);
    setExtra('view_chips', false);
    expect(getExtra('view_chips')).toBe(false);
  });
});
