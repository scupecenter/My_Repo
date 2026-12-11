import { describe, expect, it } from 'vitest';
import { CLEAR_SEED, clearValueFor } from './rangeCut';

/** C3-2: cut clears with an explicit per-type value — never a silent zero. */
describe('clearValueFor', () => {
  it('clears text to empty, numbers/dates/lists to null by default', () => {
    expect(clearValueFor({ code: 't', field_type: 'text' }, CLEAR_SEED)).toBe('');
    expect(clearValueFor({ code: 'n', field_type: 'number' }, CLEAR_SEED)).toBeNull();
    expect(clearValueFor({ code: 'd', field_type: 'date' }, CLEAR_SEED)).toBeNull();
    expect(clearValueFor({ code: 'l', field_type: 'list' }, CLEAR_SEED)).toBeNull();
  });
  it('honours the org choices for text and numbers', () => {
    expect(clearValueFor({ code: 't', field_type: 'text' }, { clear_text: 'null', clear_number: 'null' })).toBeNull();
    expect(clearValueFor({ code: 'n', field_type: 'number' }, { clear_text: 'empty', clear_number: 'zero' })).toBe(0);
  });
});
