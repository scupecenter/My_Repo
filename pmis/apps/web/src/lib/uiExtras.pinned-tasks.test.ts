import { beforeEach, describe, expect, it } from 'vitest';
import { UI_EXTRAS, getExtra, setExtra } from './uiExtras';

/** The "pinned_tasks" display option is listed in the interface options (Settings > Screens > Interface > On this device), has its default, can be switched both ways, and leaves the other options as they were. */
describe('ui extra pinned_tasks', () => {
  beforeEach(() => { localStorage.clear(); });
  it('is a listed option with its default and does not change the older options', () => {
    expect(UI_EXTRAS).toContain('pinned_tasks');
    expect(getExtra('pinned_tasks')).toBe(true);
    expect(getExtra('copy_link')).toBe(true);
  });
  it('switches on and off for the person', () => {
    setExtra('pinned_tasks', true);
    expect(getExtra('pinned_tasks')).toBe(true);
    setExtra('pinned_tasks', false);
    expect(getExtra('pinned_tasks')).toBe(false);
  });
});
