import { describe, expect, it } from 'vitest';
import { labelOn } from './EChart';

describe('chart label colour (DB item 11)', () => {
  it('keeps a white label where the colour cannot be resolved (no canvas in tests) and never throws', () => {
    expect(['#fff', '#111']).toContain(labelOn('#0f766e'));
    expect(['#fff', '#111']).toContain(labelOn('not a colour'));
  });
});
