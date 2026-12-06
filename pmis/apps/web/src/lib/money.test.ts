import { describe, expect, it } from 'vitest';
import { fmtMoney } from './money';

/** Intl separates the currency mark with narrow/no-break spaces; compare with them folded to a plain space. */
const flat = (s: string): string => s.replace(/[\s\u00a0\u202f]+/g, ' ').replace(/[\u200e\u200f]/g, '').trim();

describe('fmtMoney (shared currency formatter)', () => {
  it('English: the LYD code before a grouped amount, no forced decimals on whole dinars', () => {
    expect(flat(fmtMoney(12500, 'en'))).toBe('LYD 12,500');
    expect(flat(fmtMoney(0, 'en'))).toBe('LYD 0');
  });

  it('Arabic: the د.ل mark with grouped Latin digits, like the dates of the screen', () => {
    const s = fmtMoney(12500, 'ar');
    expect(s).toContain('د.ل');
    expect(s).toContain('12.500');
    expect(s).not.toContain('LYD');
  });

  it('keeps up to 3 decimals (LYD has 3 minor units) and never pads', () => {
    expect(flat(fmtMoney(1234.567, 'en'))).toBe('LYD 1,234.567');
    expect(flat(fmtMoney(0.5, 'en'))).toBe('LYD 0.5');
  });

  it('follows the dashboard number setting when a caller passes it (Arabic-Indic digits, grouping off)', () => {
    const s = fmtMoney(12500, 'ar', 'LYD', { arabicDigits: true, grouping: false });
    expect(s).toContain('د.ل');
    expect(s).toMatch(/[٠-٩]/);
    expect(s).not.toMatch(/[٠-٩][٬.,][٠-٩]/);
  });

  it('formats negative amounts (a settlement balance can be owed back)', () => {
    expect(fmtMoney(-250, 'en')).toContain('250');
    expect(fmtMoney(-250, 'en')).toMatch(/-|−/);
  });
});
