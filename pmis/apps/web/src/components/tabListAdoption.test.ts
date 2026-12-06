import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** MO-3: every underline tab strip uses TabList (arrow keys, roving focus). The filled-pill strips below are the only ones that keep their own markup. */
const PILL_STRIPS = ['components/AutoHints.tsx', /* selector only, not a strip */ 'components/NotificationPanel.tsx', 'components/SavedViews.tsx', 'pages/settings/studio/StudioAdd.tsx', 'pages/IntakeReview.tsx'];
const root = join(__dirname, '..');
const files = (d: string, out: string[] = []): string[] => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (p.endsWith('.tsx') && !p.endsWith('.test.tsx')) out.push(p);
  }
  return out;
};

describe('TabList adoption (MO-3)', () => {
  it('has no tab strip outside TabList except the named pill strips', () => {
    const own = files(root)
      .filter((f) => !f.endsWith('components/TabList.tsx'))
      .filter((f) => { const s = readFileSync(f, 'utf8'); return s.includes('role="tab"') && !s.includes('<TabList'); })
      .map((f) => f.slice(root.length + 1));
    expect(own.sort()).toEqual([...PILL_STRIPS].sort());
  });
});
