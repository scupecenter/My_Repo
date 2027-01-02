import { describe, expect, it } from 'vitest';
import { isDataHubPath } from './navItems';

describe('Data hub menu highlight (FINAL-N2b)', () => {
  it('a template batch page keeps Data hub highlighted', () => {
    expect(isDataHubPath('/templates/batches/abc')).toBe(true);
    expect(isDataHubPath('/templates/batches')).toBe(true);
    expect(isDataHubPath('/templates')).toBe(false);
    expect(isDataHubPath('/registers/x/batches/1')).toBe(false);
  });
});
