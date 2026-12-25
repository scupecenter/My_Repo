import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** 147: solid colours live in tokens.css as semantic tokens. index.css and
 *  settingsUi.css consume tokens only, so a theme or design change reaches
 *  every surface and no literal can drift from the palette. */
const read = (name: string) => readFileSync(join(__dirname, name), 'utf8');

describe('hard colours stay in tokens.css (147)', () => {
  it('index.css and settingsUi.css contain no hex or rgb/hsl/oklch literal', () => {
    for (const name of ['index.css', 'settingsUi.css']) {
      const css = read(name);
      expect(css, name).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css, name).not.toMatch(/\b(?:rgba?|hsla?|oklch|oklab)\(/);
    }
  });

  it('the print, v3-shadow, auth-art and settings-switch tokens are defined once in tokens.css', () => {
    const tokens = read('tokens.css');
    for (const name of [
      '--print-paper', '--print-ink', '--print-ink-2', '--print-ink-3', '--print-ink-4',
      '--print-line', '--print-line-2', '--print-line-3', '--print-black',
      '--shadow-v3-xl', '--shadow-v3-2xl', '--drop-shadow-v3-sm',
      '--auth-brand-art', '--sui-switch-thumb-shadow',
    ]) {
      expect(tokens, name).toContain(`${name}:`);
    }
    // the preserved v3 extra-large shadow is its own token, never the design scale's
    expect(read('index.css')).toContain('--shadow-xl: var(--shadow-v3-xl);');
  });
});
