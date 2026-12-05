import { beforeEach, describe, expect, it } from 'vitest';
import { UI_EXTRAS, getExtra, setExtra } from './uiExtras';

/** The "cell_history" display option is a new option: it is listed in the interface options, is OFF until a person switches it on, can be switched back off, and leaves the older options on. */
describe('ui extra cell_history', () => {
  beforeEach(() => { localStorage.clear(); });
  it('is a listed option that is off by default and does not turn the older options off', () => {
    expect(UI_EXTRAS).toContain('cell_history');
    expect(getExtra('cell_history')).toBe(false);
    expect(getExtra('copy_link')).toBe(true);
  });
  it('turns on and off for the person', () => {
    setExtra('cell_history', true);
    expect(getExtra('cell_history')).toBe(true);
    setExtra('cell_history', false);
    expect(getExtra('cell_history')).toBe(false);
  });
});
