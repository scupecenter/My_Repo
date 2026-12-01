import { describe, expect, it } from 'vitest';
import { applyKindColours, inkOn, KIND_VARS, STATE_KINDS } from './stateKinds';

/** FR-4 step 3b (0.15.1384): the global colour override of a kind lands on that kind's CSS variable pair only. */
describe('FR-4 applyKindColours', () => {
  it('sets the variable pair of an overridden kind and leaves the others untouched', () => {
    const root = document.createElement('div');
    applyKindColours({ open: '#ff8800' }, root);
    expect(root.style.getPropertyValue('--kopenBg')).toBe('#ff8800');
    expect(root.style.getPropertyValue('--kopenInk')).toBe(inkOn('#ff8800'));
    for (const k of STATE_KINDS) {
      if (k === 'open') continue;
      expect(root.style.getPropertyValue(KIND_VARS[k][0])).toBe('');
      expect(root.style.getPropertyValue(KIND_VARS[k][1])).toBe('');
    }
  });

  it('null clears the override back to the shared default', () => {
    const root = document.createElement('div');
    applyKindColours({ late: '#123456' }, root);
    expect(root.style.getPropertyValue('--klateBg')).toBe('#123456');
    applyKindColours({ late: null }, root);
    expect(root.style.getPropertyValue('--klateBg')).toBe('');
    expect(root.style.getPropertyValue('--klateInk')).toBe('');
  });

  it('inkOn gives a dark ink on a light colour and a light ink on a dark one', () => {
    expect(inkOn('#ffffff')).toBe('#1f2937');
    expect(inkOn('#000000')).toBe('#ffffff');
    expect(inkOn('not-a-colour')).toBe('var(--ink)');
  });
});
