import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// TEST2-16: one table engine announces its sort. Every component that owns a sort state
// must render aria-sort on its column headers; a new sorting table without it fails here.
const SORTING_TABLES = [
  'src/components/TableKit.tsx', // HeaderRow, the shared header of StandardTable/Register/MyWork/Archive/TaskGrid/LogTable
  'src/components/SiteMasterGrid.tsx', // its own multi-sort header
  'src/components/ui/Table.tsx', // Th sort prop for plain tables
  'src/pages/settings/studio/StudioLists.tsx', // its own sortable th
];

describe('sorting tables announce aria-sort', () => {
  it('StandardTable passes its sort state to HeaderRow', () => {
    expect(readFileSync('src/components/StandardTable.tsx', 'utf8')).toContain('sort={canSort ? sort : undefined}');
  });
  it.each(SORTING_TABLES)('%s renders aria-sort', (file) => {
    expect(readFileSync(file, 'utf8')).toContain('aria-sort');
  });
});
