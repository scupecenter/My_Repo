import { describe, expect, it } from 'vitest';
import { MENU_W, PANEL_W } from './popoverWidth';

describe('top bar pop-over widths (N-118)', () => {
  it('are two different widths', () => {
    expect(new Set([MENU_W, PANEL_W]).size).toBe(2);
  });
});
