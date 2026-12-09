import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// DS-11 rollout: every floating panel (drawer, popover, dialog card, notification panel, selection bar) takes its edge and shadow from the tokens (`.pop` or `shadow-pop`),
// so dark mode gets the deeper shadow and the stronger edge. A raw Tailwind shadow-lg/xl on a component is a light-only look.
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') && !p.endsWith('.test.tsx') ? [p] : []; });

describe('DS-11: floating panels use the dark-mode aware shadow', () => {
  it('has no raw shadow-lg or shadow-xl in components and pages', () => {
    const bad = walk('src').filter((p) => !p.endsWith('PostLogin.tsx') && /\bshadow-(lg|xl)\b/.test(readFileSync(p, 'utf8')));
    expect(bad).toEqual([]);
  });
  it('lists the panels that were moved to the token', () => {
    for (const f of ['components/NotificationPanel.tsx', 'components/DrawerFrame.tsx', 'components/ResetResultDialog.tsx']) expect(readFileSync(join('src', f), 'utf8')).toMatch(/\bpop\b/);
    expect(readFileSync('src/components/TableKit.tsx', 'utf8')).toContain('shadow-pop');
  });
});
