import { beforeEach, describe, expect, it } from 'vitest';
import { UI_EXTRAS, getExtra, setExtra } from './uiExtras';

/** The "linked_subrows" display option is a new option: it is listed in the interface options, is OFF until a person switches it on, can be switched back off, and leaves the older options on. */
describe('ui extra linked_subrows', () => {
  beforeEach(() => { localStorage.clear(); });
  it('is a listed option that is off by default and does not turn the older options off', () => {
    expect(UI_EXTRAS).toContain('linked_subrows');
    expect(getExtra('linked_subrows')).toBe(false);
    expect(getExtra('copy_link')).toBe(true);
  });
  it('turns on and off for the person', () => {
    setExtra('linked_subrows', true);
    expect(getExtra('linked_subrows')).toBe(true);
    setExtra('linked_subrows', false);
    expect(getExtra('linked_subrows')).toBe(false);
  });
});
