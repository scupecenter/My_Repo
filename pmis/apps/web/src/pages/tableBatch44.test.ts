import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Table batch 44: these screens render through StandardTable (phone cards, shared header and row look), no raw <table>. Paths are relative to src/pages. */
const SCREENS: Record<string, string> = {
  'settings/Notifications.tsx': 'screen="notif-matrix"',
  'settings/DataQuality.tsx': 'screen={`dq-${check}`}',
};

describe('table batch 44 uses StandardTable', () => {
  for (const [file, marker] of Object.entries(SCREENS)) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).not.toMatch(/<table[\s>]/);
      expect(src).toContain(marker);
    });
  }
});
