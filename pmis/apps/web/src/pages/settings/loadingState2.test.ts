import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Second set: these screens use the shared QueryFallback for loading, not a bare paragraph.
const FILES = ['settings/Lists.tsx', 'settings/StreamColumns.tsx', 'settings/ItemColumns.tsx', 'settings/RegisterRulesPanel.tsx', 'settings/RegisterColumns.tsx', 'settings/CustomRegisters.tsx', 'Matrix.tsx', 'CustomRegistersHub.tsx', '../components/ColumnDialog.tsx'];

describe('loading state, second set', () => {
  it.each(FILES)('%s uses QueryFallback', (f) => {
    const s = readFileSync(join(__dirname, '..', f), 'utf8');
    expect(s).toContain('<QueryFallback queries={[');
    expect(s).not.toMatch(/<p className="(p-4 |text-sm )?text-mute">\{t\(['"]common\.loading['"]\)\}<\/p>/);
  });
});
