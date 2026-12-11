import { describe, expect, it } from 'vitest';
import { GRID_MENUS_SEED, UI_FEATURES_SEED } from './uiFeatures';
import { FINANCE_HUB_SEED, FINANCE_WIDGETS } from './financeHub';

describe('finance hub widget defaults', () => {
  it('the interface seed and the hub seed carry every widget key, including outstanding, switched on', () => {
    for (const k of FINANCE_WIDGETS) {
      expect(UI_FEATURES_SEED.finance_hub?.widgets?.[k]).toBe(true);
      expect(FINANCE_HUB_SEED.widgets[k]).toBe(true);
    }
    expect(FINANCE_WIDGETS).toContain('outstanding');
  });
});

describe('grid menus seed (G3-1, migration 10010)', () => {
  it('the interface seed carries the grid_menus home: totals on, 5,000-cell paste limit', () => {
    expect(UI_FEATURES_SEED.grid_menus).toEqual({ totals: true, paste_max_cells: 5000, fill_pattern: 'series', clear_number: 'null', clear_text: 'empty' });
    expect(GRID_MENUS_SEED).toEqual({ totals: true, paste_max_cells: 5000, fill_pattern: 'series', clear_number: 'null', clear_text: 'empty' });
  });
});
