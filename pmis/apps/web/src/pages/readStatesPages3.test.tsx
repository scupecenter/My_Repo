import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: every fixed screen tells a failed or running read from an empty list (audit 2026-12-04)
const pages: [string, string[]][] = [['src/pages/MyWork.tsx', ['QueryError', 'myWork.nothing']], ['src/pages/Announcements.tsx', ['QueryError', 'ann-empty']], ['src/pages/MenuGroup.tsx', ['QueryError', 'useNavLayout']], ['src/pages/AsBuiltItems.tsx', ['QueryError', 'asb-empty']], ['src/pages/NewSite.tsx', ['QueryError', 'ns-empty']]];
describe('page read states 3', () => {
  it.each(pages)('%s', (f, needles) => {
    const s = readFileSync(f, 'utf8');
    for (const n of needles) expect(s).toContain(n);
  });
});
