import { describe, expect, it } from 'vitest';
import { normalizeDigits, suggestDocMeta } from '../src/documents/doc-meta-suggest';

/** REG-PROP-7 (0.15.4094): the document number and date suggestion of OCR text. Pure: no database. */
describe('suggestDocMeta', () => {
  it('reads a labelled English number and date', () => {
    const r = suggestDocMeta('GECOL POWER PROJECT  Document No: PO-1234/05  Date: 15/03/2024  page 1 of 2');
    expect(r.number[0]).toMatchObject({ value: 'PO-1234/05', source: 'labelled' });
    expect(r.date[0]).toMatchObject({ value: '2024-03-15', source: 'labelled' });
  });

  it('reads Arabic labels and Arabic-Indic digits', () => {
    const r = suggestDocMeta('محضر استلام  رقم المستند: ٤٥٦٧  تاريخ: ٢٠٢٤/١١/٠٣');
    expect(normalizeDigits('٤٥٦٧')).toBe('4567');
    expect(r.number[0]?.value).toBe('4567');
    expect(r.date[0]).toMatchObject({ value: '2024-11-03' });
  });

  it('reads month names in both languages and day-first numeric dates', () => {
    expect(suggestDocMeta('issued 3 Feb 2025, ref X-1').date[0]?.value).toBe('2025-02-03');
    expect(suggestDocMeta('بتاريخ ١٥ مارس ٢٠٢٤').date[0]?.value).toBe('2024-03-15');
    expect(suggestDocMeta('on 07.12.2023 signed').date[0]?.value).toBe('2023-12-07');
    expect(suggestDocMeta('stamp 15-3-24').date[0]?.value).toBe('2024-03-15');
  });

  it('guesses an unlabelled code below a labelled one and caps candidates', () => {
    const r = suggestDocMeta('Doc number: B7/DN/05 and also AB-9988 and CD-1122 and EF-3344');
    expect(r.number[0]).toMatchObject({ value: 'B7/DN/05', source: 'labelled' });
    expect(r.number.length).toBeLessThanOrEqual(3);
    expect(r.number.slice(1).every((c) => c.source === 'guessed')).toBe(true);
  });

  it('refuses impossible dates and returns empty lists on empty text', () => {
    const r = suggestDocMeta('meeting on 32/13/2024 with the team');
    expect(r.date).toHaveLength(0);
    const e = suggestDocMeta('');
    expect(e.number).toHaveLength(0);
    expect(e.date).toHaveLength(0);
  });

  it('does not read a date as a number', () => {
    const r = suggestDocMeta('Date: 2024-03-15');
    expect(r.number.find((c) => c.value.includes('2024-03-15'))).toBeUndefined();
  });
});
