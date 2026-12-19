import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 32: these screens render through StandardTable (phone cards, shared header and row look), no raw <table>. Paths are relative to src/pages. */
const SCREENS: Record<string, string> = {
  'library/Forms.tsx': 'library-forms',
};

describe('table batch 32 uses StandardTable', () => {
  for (const [file, key] of Object.entries(SCREENS)) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).not.toMatch(/<table[\s>]/);
      expect(src).toContain(`screen="${key}"`);
    });
  }
});

describe('library forms count is filtered-of-total, not results-as-total', () => {
  it('Forms passes the unfiltered total and the filtered count', () => {
    const src = readFileSync(join(__dirname, 'library/Forms.tsx'), 'utf8');
    expect(src).toContain('total={all.length}');
    expect(src).toContain('filteredTotal={items.length}');
  });

  it('StandardTable prefers filteredTotal and keeps the client-filter default', () => {
    const src = readFileSync(join(__dirname, '../components/StandardTable.tsx'), 'utf8');
    expect(src).toContain('filteredTotal?: number');
    expect(src).toContain('filtered={filteredTotal ?? (needle ? shown.length : total ?? rows.length)}');
  });
});
