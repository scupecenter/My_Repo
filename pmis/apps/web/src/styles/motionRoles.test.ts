import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(`${process.cwd()}/src/styles/motion.css`, 'utf8');

describe('MO-1 motion roles', () => {
  it('defines the three role durations, scaled by one speed variable', () => {
    expect(css).toMatch(/--motion-micro: calc\(100ms \* var\(--motion-speed\)\)/);
    expect(css).toMatch(/--motion-panel: calc\(220ms \* var\(--motion-speed\)\)/);
    expect(css).toMatch(/--motion-page: calc\(320ms \* var\(--motion-speed\)\)/);
  });
  it('keeps the old tokens as aliases and the single reduced-motion rule', () => {
    expect(css).toMatch(/--motion-fast: var\(--motion-micro\)/);
    expect(css).toMatch(/--motion-base: var\(--motion-panel\)/);
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
    expect(css).toMatch(/html\[data-motion='reduced'\]/);
  });
  it('has an enter and an exit for dialog and popover, and logical offsets for the toast', () => {
    for (const k of ['mo-dialog', 'mo-overlay', 'mo-popover', 'mo-menu', 'mo-toast', 'mo-tooltip', 'mo-tab-panel']) expect(css).toContain(`.${k}`);
    expect(css).toContain(".mo-dialog[data-state='closed']");
    expect(css).toContain(".mo-popover[data-state='closed']");
    expect(css).toMatch(/mo-toast-in[^}]*--dir-sign/);
  });

  it('rollout: every hand-built dialog, menu, tooltip and tab panel carries its role class', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const need: Array<[string, string[]]> = [
      ['pages/settings/SlaTasksPanel.tsx', ['mo-overlay', 'mo-dialog']],
      ['pages/settings/IssueTaskMap.tsx', ['mo-overlay', 'mo-dialog']],
      ['components/DashboardShare.tsx', ['mo-overlay', 'mo-dialog']],
      ['components/TwoFactor.tsx', ['mo-overlay', 'mo-dialog']],
      ['components/Shell.tsx', ['mo-overlay']],
      ['components/RowActions.tsx', ['mo-menu', 'mo-tooltip']],
      ['components/RecordTools.tsx', ['mo-menu']],
      ['components/PeopleAdmin.tsx', ['mo-menu']],
      ['components/SiteMasterGrid.tsx', ['mo-menu']],
      ['pages/Roles.tsx', ['mo-tab-panel']],
      ['components/QuickTour.tsx', ['mo-overlay', 'mo-dialog-x']],
      ['components/ShortcutsHelp.tsx', ['mo-overlay', 'mo-dialog-x']],
    ];
    for (const [f, roles] of need) {
      const src = readFileSync(resolve(process.cwd(), 'src', f), 'utf8');
      for (const r of roles) expect(src, `${f} ${r}`).toContain(r);
    }
  });
  it('translate-centred dialogs keep their centring through the animation, mirrored in RTL', () => {
    expect(css).toMatch(/@keyframes mo-dialog-x-in[^}]*translateX\(calc\(var\(--dir-sign, 1\) \* -50%\)\)/);
    expect(css).toMatch(/@keyframes mo-dialog-x-out[^}]*translateX\(calc\(var\(--dir-sign, 1\) \* -50%\)\)/);
  });
});
