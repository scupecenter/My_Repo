import { describe, expect, it } from 'vitest';
import { changedColumnsDetail } from '../src/templates/header-diff';

/** G3: the pure part of the refusal detail for a changed header row, with no database. */
describe('changedColumnsDetail', () => {
  const issued = ['Date', 'Name', 'Kind'];
  it('is empty when nothing differs', () => {
    expect(changedColumnsDetail(issued, ['Date', 'Name', 'Kind'])).toBe('');
  });
  it('names the changed column by its number, what the file reads and what the template has', () => {
    expect(changedColumnsDetail(issued, ['Date', 'Title', 'Kind'])).toBe(' Changed: column 2 reads "Title" but the template has "Name".');
  });
  it('names a missing cell as empty', () => {
    expect(changedColumnsDetail(issued, ['Date', 'Name'])).toBe(' Changed: column 3 reads "" but the template has "Kind".');
  });
  it('lists at most 6 columns and counts the rest, cutting long text to 40 characters', () => {
    const many = Array.from({ length: 8 }, (_, i) => `H${i + 1}`);
    const out = changedColumnsDetail(many, many.map((h) => `${h}x`));
    expect(out.match(/column \d+ reads/g)).toHaveLength(6);
    expect(out).toContain('; and 2 more.');
    const long = 'L'.repeat(60);
    expect(changedColumnsDetail(['A'], [long])).toContain(`"${'L'.repeat(40)}..."`);
  });
});
