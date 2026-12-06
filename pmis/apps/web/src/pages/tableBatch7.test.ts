import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 7: these screens render through StandardTable (cards on mobile, shared header and row roles), no raw <table>. */
const SCREENS: Record<string, string[]> = {
  'WarehouseLogistics.tsx': ['wh-reorder', 'wh-rma'],
  'TemplateMapping.tsx': ['tmap-fields', 'tmap-aliases-'],
};

describe('table batch 7 uses StandardTable', () => {
  for (const [file, keys] of Object.entries(SCREENS)) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).not.toMatch(/<table[\s>]/);
      for (const k of keys) expect(src).toContain(`screen=${k.endsWith('-') ? '{`' + k : '"' + k + '"'}`);
    });
  }
});
