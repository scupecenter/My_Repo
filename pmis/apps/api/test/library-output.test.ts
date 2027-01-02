import { describe, expect, it } from 'vitest';
import { htmlTables, plainText, renamed, wordPage } from '../src/library/output';

/** Output forms of a generated Library document (plan 2e): the table reader, the Word wrapper and the file names. No database. */
describe('library output forms', () => {
  it('reads the tables of a page, row by row, decoding entities', () => {
    const t = htmlTables('<p>x</p><table><thead><tr><th>Item</th><th>Qty</th></tr></thead><tbody><tr><td>Cable &amp; plug</td><td>12</td></tr><tr><td>Pole<br>2</td><td>3</td></tr></tbody></table><table><tr><td>a</td></tr></table>');
    expect(t).toHaveLength(2);
    expect(t[0]!.rows).toEqual([['Item', 'Qty'], ['Cable & plug', '12'], ['Pole 2', '3']]);
    expect(t[1]!.rows).toEqual([['a']]);
  });

  it('finds no table in a page without one, and survives broken markup', () => {
    expect(htmlTables('<p>nothing</p>')).toEqual([]);
    expect(htmlTables('<table><tr><td>open')).toEqual([]);
    expect(plainText('<b>a</b>&nbsp;&lt;b&gt; &unknown; x')).toBe('a <b> &unknown; x');
  });

  it('is linear on hostile markup', () => {
    const bad = '<table>' + '<tr><td>'.repeat(20000) + '</table>';
    const t0 = Date.now();
    htmlTables(bad);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('puts the page in the Word wrapper and names files by form', () => {
    const w = wordPage('<html><head><title>x</title></head><body><p>Hi</p></body></html>', 'PAC-1.html');
    expect(w).toContain('xmlns:w="urn:schemas-microsoft-com:office:word"');
    expect(w).toContain('<p>Hi</p>');
    expect(wordPage('<p>bare</p>', 'a')).toContain('<body><p>bare</p></body>');
    expect(renamed('SITE_PAC-0001.html', 'word')).toBe('SITE_PAC-0001.doc');
    expect(renamed('SITE_PAC-0001.html', 'pdf')).toBe('SITE_PAC-0001.pdf');
    expect(renamed('noext', 'xlsx')).toBe('noext.xlsx');
  });
});
