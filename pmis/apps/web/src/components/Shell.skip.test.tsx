import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync('src/components/Shell.tsx', 'utf8');

describe('N-069 skip link and announcer (switch: skip_link)', () => {
  it('has a skip link targeting a focusable main landmark', () => {
    expect(src).toContain('href="#main-content"');
    expect(src).toContain('id="main-content" tabIndex={-1}');
  });
  it('announces route changes through a polite live region', () => {
    expect(src).toContain('data-testid="route-announcer"');
    expect(src).toContain('aria-live="polite"');
  });
  it('both can be switched off in Settings > Screens > Interface > On this device', async () => {
    expect(src).toContain('useExtra("skip_link")');
    const { UI_EXTRAS, getExtra, setExtra } = await import('@/lib/uiExtras');
    expect(UI_EXTRAS).toContain('skip_link');
    expect(getExtra('skip_link')).toBe(true);
    localStorage.setItem('pmis.appearance.user', 'u1'); // the signed-in shell binds the account before any switch flips
    setExtra('skip_link', false);
    expect(getExtra('skip_link')).toBe(false);
    setExtra('skip_link', true);
  });
});
