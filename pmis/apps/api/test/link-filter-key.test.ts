import { describe, expect, it } from 'vitest';
import { linkFilterKey, parseLinkFilterKey } from '../src/views/link-filter-key';

describe('filter through a link: field id', () => {
  it('builds lk_<link field>__<target field> and reads it back', () => {
    const k = linkFilterKey('procurement_order_id', 'state_note');
    expect(k).toBe('lk_procurement_order_id__state_note');
    expect(parseLinkFilterKey(k as string)).toEqual({ linkField: 'procurement_order_id', targetField: 'state_note' });
  });
  it('refuses a code that is not a field code, or that holds a double underscore', () => {
    expect(linkFilterKey('Order', 'x')).toBeNull();
    expect(linkFilterKey('a b', 'x')).toBeNull();
    expect(linkFilterKey('a__b', 'x')).toBeNull();
    expect(linkFilterKey('a', 'x__y')).toBeNull();
    expect(linkFilterKey('a_', 'x')).toBeNull();
    expect(linkFilterKey('1a', 'x')).toBeNull();
  });
  it('refuses an id longer than the compiler allows', () => {
    expect(linkFilterKey('a'.repeat(30), 'b'.repeat(30))).toBeNull();
    expect(linkFilterKey('a'.repeat(20), 'b'.repeat(20))).not.toBeNull();
  });
  it('does not read other ids as link ids', () => {
    expect(parseLinkFilterKey('f:code')).toBeNull();
    expect(parseLinkFilterKey('lk_only')).toBeNull();
    expect(parseLinkFilterKey('lk_a__b__c')).toBeNull();
    expect(parseLinkFilterKey('site_code')).toBeNull();
  });
});
