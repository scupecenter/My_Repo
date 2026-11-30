import { describe, expect, it } from 'vitest';
import { parseSearchScope } from './search';

describe('parseSearchScope (L-A3)', () => {
  it('a group name before a colon limits the search to that group', () => {
    expect(parseSearchScope('snags: leak')).toEqual({ scope: { types: ['snags'] }, text: 'leak' });
    expect(parseSearchScope('Risks:crane')).toEqual({ scope: { types: ['risks'] }, text: 'crane' });
  });
  it('in:<register> limits the register groups to one register', () => {
    expect(parseSearchScope('in:procurement cable 4x16')).toEqual({ scope: { types: ['registers', 'linked'], register: 'procurement' }, text: 'cable 4x16' });
  });
  it('an unknown prefix, or in: without a text, is just text', () => {
    expect(parseSearchScope('foo: bar')).toEqual({ scope: null, text: 'foo: bar' });
    expect(parseSearchScope('in:procurement')).toEqual({ scope: null, text: 'in:procurement' });
    expect(parseSearchScope('Tripoli site')).toEqual({ scope: null, text: 'Tripoli site' });
  });
});
