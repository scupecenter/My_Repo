import { describe, expect, it } from 'vitest';
import { UI_FEATURES_SEED } from './uiFeatures';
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
