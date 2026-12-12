import { describe, expect, it } from 'vitest';
import en from './en.json';
import ar from './ar.json';

/** Data-entry validation messages: every field error code has an English and an Arabic text, and an Arabic text that is not the English one. */
describe('fieldError parity', () => {
  const e = en.fieldError as Record<string, string>;
  const a = ar.fieldError as Record<string, string>;
  it('has the same codes in both languages', () => {
    expect(Object.keys(a).sort()).toEqual(Object.keys(e).sort());
  });
  it('has Arabic text, not a copy of the English', () => {
    const copied = Object.keys(e).filter((k) => !/[\u0600-\u06FF]/.test(a[k]));
    expect(copied).toEqual([]);
  });
  it('covers the codes the password policy, permissions, export and registers screens can return', () => {
    for (const k of ['too_short', 'common_password', 'contains_email', 'manager_loop', 'unknown_module', 'not_100', 'too_many_codes', 'list_parent_mismatch', 'unsafe_html', 'must_be_future']) expect(a[k], k).toBeTruthy();
  });
});
