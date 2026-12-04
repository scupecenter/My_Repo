import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv';

/** Warehouse inbound P4: the CSV reader of the receipt import takes commas, semicolons and quotes, and keys by the lower-case header. */
describe('receipt import csv', () => {
  it('reads a comma file with quotes', () => {
    const r = parseCsv('Doc_No,item_code,qty,serials\n"PL,1",KZ00,3,"S1;S2"\n');
    expect(r).toEqual([{ doc_no: 'PL,1', item_code: 'KZ00', qty: '3', serials: 'S1;S2' }]);
  });
  it('reads a semicolon file and keeps empty cells', () => {
    const r = parseCsv('item_code;qty;pack_no\nA1;2;\nB2;5;P-9');
    expect(r).toEqual([{ item_code: 'A1', qty: '2', pack_no: '' }, { item_code: 'B2', qty: '5', pack_no: 'P-9' }]);
  });
});
