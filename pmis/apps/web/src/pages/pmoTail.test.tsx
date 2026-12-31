import { describe, expect, it } from 'vitest';
import { fillContentVariables, SET14_KEYS } from './PmoTailPages';

describe('pmoTail (1D-C)', () => {
  it('SET-14 lists all 50 registry-only keys', () => {
    expect(SET14_KEYS).toHaveLength(50);
    expect(new Set(SET14_KEYS).size).toBe(50);
  });
  it('content variables fill from the current project and week (PMO-26)', () => {
    expect(fillContentVariables('Project {{project}} week {{week}}', { project: 'P1', week: '3' }))
      .toBe('Project P1 week 3');
  });
});
