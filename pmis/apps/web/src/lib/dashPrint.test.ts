import { describe, expect, it } from 'vitest';
import { cardToCsv, filterSummary } from './dashPrint';

describe('dashboard print and one-card export (DB-P15)', () => {
  it('writes only the parts that have a value', () => {
    expect(filterSummary([{ label: 'Tab', value: 'PMO' }, { label: 'Region', value: '' }, { label: 'As of', value: '2026-11-30' }])).toBe('Tab: PMO · As of: 2026-11-30');
    expect(filterSummary([])).toBe('');
  });
  it('turns the table of a card into CSV, quoting what needs it', () => {
    const el = document.createElement('section');
    el.innerHTML = '<table><thead><tr><th>Region</th><th>Sites</th></tr></thead><tbody><tr><td>North, East</td><td>12</td></tr><tr><td>He said "ok"</td><td>3</td></tr></tbody></table>';
    expect(cardToCsv(el)).toBe('Region,Sites\r\n"North, East",12\r\n"He said ""ok""",3');
  });
  it('gives null for a card without a table', () => {
    const el = document.createElement('section');
    el.textContent = 'just numbers';
    expect(cardToCsv(el)).toBeNull();
  });
});
