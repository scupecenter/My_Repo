import { describe, expect, it } from 'vitest';
import { invoicedTotalFor } from '../src/registers/registers.service';

describe('invoicedTotalFor (0889, L10)', () => {
  it('is null when no invoice names the order', () => {
    expect(invoicedTotalFor(new Map(), 'a', 'b')).toBeNull();
  });
  it('adds the invoices that name the record id and the entity id, once when they are the same', () => {
    expect(invoicedTotalFor(new Map([['a', 100.5], ['b', 20]]), 'a', 'b')).toBe(120.5);
    expect(invoicedTotalFor(new Map([['a', 100]]), 'a', 'a')).toBe(100);
    expect(invoicedTotalFor(new Map([['b', 7]]), 'a', 'b')).toBe(7);
  });
});
