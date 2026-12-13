import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Connect/mobile presentation: adapted Primer language over the existing identity tokens.
 *  Presentation only - these guards pin the consumption contract, not any feature. */
const css = readFileSync(join(__dirname, 'connect.css'), 'utf8');
const connect = readFileSync(join(__dirname, '..', 'pages', 'Connect.tsx'), 'utf8');
const ask = readFileSync(join(__dirname, '..', 'components', 'AskPanel.tsx'), 'utf8');
const presence = readFileSync(join(__dirname, '..', 'components', 'PresenceMenu.tsx'), 'utf8');

describe('Connect presentation alignment', () => {
  it('scopes every rule to the Connect surface (page, Ask panel, presence menu)', () => {
    expect(connect).toContain('data-connect-surface');
    expect(ask).toContain('data-connect-surface');
    expect(presence).toContain('data-connect-surface');
    for (const line of css.split('\n')) {
      if (line.includes('{') && !line.trim().startsWith('@') && !line.trim().startsWith('/*')) {
        expect(line).toContain('[data-connect-surface]');
      }
    }
  });
  it('consumes identity tokens and never redefines status colours or hard-codes a colour', () => {
    expect(css).toContain('var(--accent)');
    expect(css).toContain('var(--font)');
    expect(css).not.toMatch(/--(done|open|wait|late|lock)\s*:/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
  it('consumes desktop density but mobile touch targets override it at 44px', () => {
    expect(css).toContain('html[data-ui-density=compact] [data-connect-surface]');
    expect(css).toContain('html[data-ui-density=comfortable] [data-connect-surface]');
    const mobile = css.slice(css.indexOf('@media (max-width:767px),(pointer:coarse)'));
    expect(mobile).toContain('html[data-ui-density] [data-connect-surface]');
    expect(mobile).toContain('--connect-control-h:44px');
    expect(mobile).toContain('min-height:44px');
  });
  it('keeps menus, lists, tabs, buttons and search in one control language, RTL-logical only', () => {
    for (const sel of ['[role=menu]', '[data-testid=connect-tabs]', '.btn', '[data-testid=msg-search-input]', '[data-testid=msg-search-filters]', '[data-testid=thread-list]']) {
      expect(css).toContain(sel);
    }
    expect(css).not.toMatch(/(?:margin|padding|border|inset)-(?:left|right)\s*:/);
    expect(css).not.toMatch(/text-align\s*:\s*(?:left|right)/);
  });
});
