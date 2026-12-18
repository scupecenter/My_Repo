import { readFileSync } from 'node:fs';
import { resolve as path } from 'node:path';
import { describe, expect, it } from 'vitest';

// SKILLS-FIX-20261218-13: env(safe-area-inset-*) only reports real insets when
// the viewport meta carries viewport-fit=cover; without it every inset is 0
// and the bottom bars sit under the home indicator / notch. The fixed
// surfaces that touch a screen edge pad by the matching inset: bottom tab
// bar and field tabs (bottom + inline for landscape), the Ask bottom sheet
// (bottom + inline), and the dialog overlay (all four sides).
const read = (p: string) => readFileSync(path(process.cwd(), p), 'utf8');

describe('safe-area insets (SKILLS-FIX-20261218-13)', () => {
  it('viewport opts into the full screen so insets are real', () => {
    expect(read('index.html')).toContain('viewport-fit=cover');
  });
  it('fixed edge surfaces pad by their insets', () => {
    for (const f of ['src/components/BottomTabBar.tsx', 'src/pages/Field.tsx']) {
      const s = read(f);
      expect(s, f).toContain('env(safe-area-inset-bottom)');
      expect(s, f).toContain('env(safe-area-inset-left)');
      expect(s, f).toContain('env(safe-area-inset-right)');
    }
    const ask = read('src/components/AskPanel.tsx');
    expect(ask).toContain('env(safe-area-inset-bottom)');
    expect(ask).toContain('env(safe-area-inset-left)');
    expect(ask).toContain('env(safe-area-inset-right)');
    const css = read('src/styles/index.css');
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(css).toContain(`max(16px,env(safe-area-inset-${side}))`);
    }
  });
});
