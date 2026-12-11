import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * S2-1, must-have م-14: the DS-11 tokens exist in both themes, with dark
 * values that differ where the design needs them (info ink). If a token is
 * renamed or dropped here, the shared components lose their colours.
 */
const css = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8');
const light = css.slice(0, css.indexOf('[data-theme=dark]'));
const dark = css.slice(css.indexOf('[data-theme=dark]'));

const TOKENS = ['--info:', '--infoBg:', '--infoInk:', '--lvl-0:', '--lvl-1:', '--lvl-2:', '--lvl-3:', '--line-strong:', '--shadow-pop:'];

describe('DS-11 tokens', () => {
  it('defines every DS-11 token in the light theme and in the dark theme', () => {
    for (const t of TOKENS) {
      expect(light, `light theme is missing ${t}`).toContain(t);
      expect(dark, `dark theme is missing ${t}`).toContain(t);
    }
  });

  it('gives the info ink a darker value in the dark theme so it stays readable', () => {
    expect(light).toContain('--infoInk:var(--ink-blue-8);');
    expect(dark).toContain('--infoInk:var(--ink-blue-9);');
  });

  it('builds the pop shadow on the existing shadow scale, in both themes', () => {
    expect(light).toContain('--shadow-pop:var(--shadow-md);');
    expect(dark).toContain('--shadow-pop:var(--shadow-md);');
  });
});
