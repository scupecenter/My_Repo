import { describe, expect, it } from 'vitest';
import type { FreeTable } from '../src/master-import/free-layout';
import { classifyTable, headerScore, type InboxConfig } from '../src/master-import/inbox-classify';

/** DI-7: the classifier of the file inbox. Pure: no database. */
const cfg: InboxConfig = { enabled: true, min_score: 2, rules: [
  { kind: 'site', words: ['site', 'site code', 'موقع'] },
  { kind: 'contractor', words: ['contractor', 'مقاول'] },
] };
const table = (headers: string[], rows: (string | number)[][]): FreeTable => ({
  sheet: 'S', title: null, header_row: 1, first_row: 2, last_row: rows.length + 1,
  columns: headers.map((h, i) => ({ col: String.fromCharCode(65 + i), header: h, key: h.toLowerCase().replace(/\W+/g, '_'), type: typeof rows[0]?.[i] === 'number' ? 'number' : 'text', filled: rows.length })),
  rows: rows.map((r, k) => ({ row_no: k + 2, values: Object.fromEntries(headers.map((h, i) => [h.toLowerCase().replace(/\W+/g, '_'), r[i] ?? null])) })),
  dropped: [], notes: [],
});

describe('inbox classification', () => {
  it('scores an equal header 3, a header holding the words 2, others 0', () => {
    expect(headerScore('Site Code', cfg.rules[0]!)).toBe(3);
    expect(headerScore('Main site name', cfg.rules[0]!)).toBe(2);
    expect(headerScore('Website', cfg.rules[0]!)).toBe(0);
  });
  it('takes the best column and the distinct names, with their row', () => {
    const p = classifyTable(table(['No', 'Site', 'Contractor'], [[1, 'TRP-1', 'Acme'], [2, 'TRP-1', 'Beta'], [3, 'TRP-2', 'Acme']]), cfg);
    expect(p.kind).toBe('site');
    expect(p.values.map((v) => v.value)).toEqual(['TRP-1', 'TRP-2']);
    expect(p.values[0]!.source).toBe('S row 2');
  });
  it('leaves a table alone when no rule matches or the score is under the minimum', () => {
    expect(classifyTable(table(['A', 'B'], [['x', 'y']]), cfg).skipped_reason).toBe('no_rule_matched');
    expect(classifyTable(table(['Main site name'], [['x']]), { ...cfg, min_score: 3 }).skipped_reason).toBe('below_min_score');
  });
});
