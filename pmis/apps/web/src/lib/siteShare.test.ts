import { describe, expect, it } from 'vitest';
import { siteSummaryText, whatsappUrl } from './siteShare';

describe('site summary share (N-073)', () => {
  const s = { code: 'WM103', name: 'Zawiya North', nameAr: 'الزاوية الشمالية', region: 'West', scenario: 'New Build', status: 'In progress', url: 'https://pmis.example/sites/1' };
  it('writes one line per fact and ends with the link', () => {
    const t = siteSummaryText(s, '12 of 40');
    expect(t.split('\n')).toEqual(['WM103 Zawiya North', 'الزاوية الشمالية', 'West · New Build', 'In progress · 12 of 40', 'https://pmis.example/sites/1']);
  });
  it('skips what is missing', () => {
    expect(siteSummaryText({ code: 'A1', name: '', status: 'Open', url: 'u' }).split('\n')).toEqual(['A1', 'Open', 'u']);
  });
  it('encodes the text into the WhatsApp link', () => {
    expect(whatsappUrl('a b\nc')).toBe('https://wa.me/?text=a%20b%0Ac');
  });
});
