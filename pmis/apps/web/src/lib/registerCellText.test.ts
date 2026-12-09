import { describe, expect, it } from 'vitest';
import { numCellText } from './registerCellText';

// XL-6 e4: the grid cell of a computed column shows the dashboard number format like any number column.
describe('numCellText', () => {
  it('formats a computed value like a number', () => {
    expect(numCellText('computed', 1234.5)).toBe('1,234.5');
    expect(numCellText('number', 1234.5)).toBe('1,234.5');
  });
  it('clamps a percentage and leaves other types alone', () => {
    expect(numCellText('percentage', 145)).toBe('100%');
    expect(numCellText('text', 5)).toBeNull();
    expect(numCellText('computed', '7')).toBeNull();
    expect(numCellText('computed', Number.NaN)).toBeNull();
  });
});
