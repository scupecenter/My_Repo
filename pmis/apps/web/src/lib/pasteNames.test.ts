import { describe, expect, it } from 'vitest';
import { parsePastedNames } from './pasteNames';

describe('names from pasted text (DI-10)', () => {
  it('reads lines, lists, bullets and notes, drops quotes, greetings and the signature, keeps order and removes repeats', () => {
    const text = ['Hi team,', '> old reply line', '1. Acme Telecom - new contractor', '2) Beta Works (cw)', '- gamma ltd; Delta Co', 'ACME  telecom', 'Ahmed Ali, Sara Nour', '', '-- ', 'Regards', 'Ignored Name'].join('\n');
    const r = parsePastedNames(text);
    expect(r.names).toEqual(['Acme Telecom', 'Beta Works', 'gamma ltd', 'Delta Co', 'Ahmed Ali', 'Sara Nour']);
    expect(r.dropped).toBe(2);
  });
  it('caps the list and ignores one-letter pieces', () => {
    expect(parsePastedNames('a\nbb\ncc\ndd', 2).names).toEqual(['bb', 'cc']);
  });
});
