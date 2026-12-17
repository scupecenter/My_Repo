import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Primer foundation guard for the Dashboard / tables / forms / filters slice.
 * Presentation only: Primer grammar over the product's semantic tokens, so the seven
 * colour/identity profiles (the six switchable designs plus primer), light/dark, the
 * status colours, Cairo and RTL all keep working exactly as before.
 */
const css = readFileSync(join(__dirname, 'primer.css'), 'utf8');
const tokens = readFileSync(join(__dirname, 'tokens.css'), 'utf8');
const index = readFileSync(join(__dirname, 'index.css'), 'utf8');
const brands = readFileSync(join(__dirname, '..', 'lib', 'brands.ts'), 'utf8');

describe('primer presentation (dashboard, tables, forms, filters)', () => {
  it('is imported by the one stylesheet entry, after the appearance profiles', () => {
    expect(index).toContain("@import './primer.css';");
    expect(index.indexOf('appearance.css')).toBeLessThan(index.indexOf('primer.css'));
  });

  it('aliases Primer token names onto the semantic tokens, never raw status colours', () => {
    for (const name of ['--bgColor-default', '--fgColor-default', '--borderColor-default',
      '--control-bgColor-rest', '--button-primary-bgColor-rest', '--focus-outlineColor']) {
      expect(css, name).toContain(`${name}:var(--`);
    }
    // status meaning is fixed by tokens.css; this layer must not redefine it
    expect(css).not.toMatch(/--(done|open|wait|late|lock)(Bg|Ink)?:/);
    expect(css).not.toMatch(/--state-[a-z]+-(fg|bg|border):/);
  });

  it('registers the seventh (primer) profile in light and dark, above the same foundation', () => {
    // selectable and savable like the other six: lib/brands.ts lists it (9679 registers it
    // in the API enum, users.ui_brand and ui_brands() as well)
    expect(brands).toContain("'current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer'");
    expect(tokens).toContain('[data-brand=primer]:not([data-theme=dark])');
    expect(tokens).toContain('[data-theme=dark][data-brand=primer]');
    // profile blocks recolour semantic tokens only (accent/surface/ink/line/sidebar)
    const block = tokens.slice(tokens.indexOf('[data-brand=primer]'));
    expect(block).toContain('--accent:');
    expect(block).not.toMatch(/--(done|open|wait|late|lock)/);
  });

  it('covers dashboard, every table surface, forms and the collective filter', () => {
    for (const sel of ["[data-testid='page-dashboard']", "[data-testid='page-pmo']",
      '[data-table-standard]', '.gx-head', '.gx-row',
      "[data-testid='unified-filter']", "[data-testid='filter-popover']",
      "[data-testid='filter-tree']", "[data-primer='form']", "[data-primer='form-dialog']",
      "[data-primer='segmented-control']", "[data-primer='underline-nav']",
      "[data-testid='tile-map']", '.pipe .st']) {
      expect(css, sel).toContain(sel);
    }
    // FormControl states and the advanced AND/OR grouping stay visible
    expect(css).toContain("[aria-invalid='true']");
    expect(css).toContain("[data-testid^='filter-group-']");
  });

  it('keeps Cairo and RTL: logical properties only, no physical sides, no font override', () => {
    expect(css).toContain('font-family:var(--font)');
    expect(css).not.toMatch(/font-family:(?!var\(--font\))/);
    expect(css).not.toMatch(/(margin|padding|border|inset)-(left|right)\s*:/);
    expect(css).not.toMatch(/text-align:\s*(left|right)/);
    expect(css).toContain('border-inline-start');
  });

  it('keeps the primary foreground on a selected primary tab (contrast on the accent fill)', () => {
    // the dashboard tabs are btn-primary when selected: the UnderlineNav selected-tab
    // colour must not override the primary foreground (axe color-contrast, all profiles)
    expect(css).toContain("[role='tab'][aria-selected='true'].btn-primary");
    expect(css).toContain('color:var(--button-primary-fgColor-rest)');
  });

  it('respects reduced motion, forced colours and print', () => {
    expect(css).toContain('@media (prefers-reduced-motion:reduce)');
    expect(css).toContain('@media (forced-colors:active)');
    expect(css).toContain('@media print');
  });
});
