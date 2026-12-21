import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Carbon foundation guard for the PMO / tables / forms / filters slice. The Dashboard
 * is outside this foundation and keeps its own design and presentation exactly as it is.
 * Presentation only: Carbon grammar over the product's semantic tokens, so the seven
 * colour/identity profiles (the six switchable designs plus carbon), light/dark, the
 * status colours, IBM Plex Sans Arabic and RTL all keep working exactly as before.
 */
const css = readFileSync(join(__dirname, 'carbon.css'), 'utf8');
const tokens = readFileSync(join(__dirname, 'tokens.css'), 'utf8');
const index = readFileSync(join(__dirname, 'index.css'), 'utf8');
const brands = readFileSync(join(__dirname, '..', 'lib', 'brands.ts'), 'utf8');

describe('carbon presentation (PMO, tables, forms, filters; dashboard excluded)', () => {
  it('is imported by the one stylesheet entry, after the appearance profiles', () => {
    expect(index).toContain("@import './carbon.css';");
    expect(index.indexOf('appearance.css')).toBeLessThan(index.indexOf('carbon.css'));
  });

  it('aliases Carbon $ token names onto the semantic tokens, never raw status colours', () => {
    for (const name of ['--cds-layer-01', '--cds-text-primary', '--cds-border-subtle',
      '--cds-field', '--cds-button-primary', '--cds-focus']) {
      expect(css, name).toContain(`${name}:var(--`);
    }
    // status meaning is fixed by tokens.css; this layer must not redefine it
    expect(css).not.toMatch(/--(done|open|wait|late|lock)(Bg|Ink)?:/);
    expect(css).not.toMatch(/--state-[a-z]+-(fg|bg|border):/);
  });

  it('registers the seventh (carbon) profile in light and dark, above the same foundation', () => {
    // selectable and savable like the other six: lib/brands.ts lists it (9679 registers it
    // in the API enum, users.ui_brand and ui_brands() as well)
    expect(brands).toContain("'current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon'");
    expect(tokens).toContain('[data-brand=carbon]:not([data-theme=dark])');
    expect(tokens).toContain('[data-theme=dark][data-brand=carbon]');
    // profile blocks recolour semantic tokens only (accent/surface/ink/line/sidebar)
    const block = tokens.slice(tokens.indexOf('[data-brand=carbon]'));
    expect(block).toContain('--accent:');
    expect(block).not.toMatch(/--(done|open|wait|late|lock)/);
  });

  it('covers PMO, every table surface, forms and the collective filter, never the dashboard', () => {
    for (const sel of ["[data-testid='page-pmo']",
      '[data-table-standard]', '.gx-head', '.gx-row',
      "[data-testid='unified-filter']", "[data-testid='filter-popover']",
      "[data-testid='filter-tree']", "[data-carbon='form']", "[data-carbon='form-dialog']",
      "[data-carbon='segmented-control']", "[data-carbon='underline-nav']",
      "[data-testid='tile-map']"]) {
      expect(css, sel).toContain(sel);
    }
    // the dashboard keeps its own design and presentation, outside this foundation:
    // app-scope rules reach every screen (TEST2-13) but always exclude the dashboard
    // subtree (TEST2-14), and Carbon never reads the dashboard's own density
    expect(css).toContain("[data-carbon='app']");
    expect(css).toContain(".btn:not([data-testid='page-dashboard'] .btn)");
    expect(css).toContain(".input:not([data-testid='page-dashboard'] .input)");
    expect(css).toContain(".gx-row:not([data-testid='page-dashboard'] .gx-row)");
    expect(css).not.toContain('data-dash' + '-density');
    expect(css).not.toMatch(/^\.gx-(head|row)\{/m);
    expect(css).not.toContain(":where([data-testid='page-dashboard']) .");
    // FormControl states and the advanced AND/OR grouping stay visible
    expect(css).toContain("[aria-invalid='true']");
    expect(css).toContain("[data-testid^='filter-group-']");
  });

  it('keeps IBM Plex Sans Arabic and RTL: logical properties only, no physical sides, no font override', () => {
    expect(css).toContain('font-family:var(--font)');
    expect(css).not.toMatch(/font-family:(?!var\(--font\))/);
    expect(css).not.toMatch(/(margin|padding|border|inset)-(left|right)\s*:/);
    expect(css).not.toMatch(/text-align:\s*(left|right)/);
    expect(css).toContain('border-inline-start');
  });

  it('leaves dashboard tabs and pipeline to the dashboard design (no Carbon repaint)', () => {
    // dashboard tab/pipeline styling is the dashboard's own (index.css), never Carbon's:
    // no selected-tab or pipeline rule may be scoped to page-dashboard here
    expect(css).not.toContain("[data-testid='page-dashboard']) [role='tab']");
    expect(css).not.toContain('.pipe .st');
    // the PMO underline-nav selected state stays Carbon
    expect(css).toContain(":where([data-carbon='underline-nav']) button[aria-pressed='true']");
  });

  it('has three real density grades 48/40/32 (normal is not folded)', () => {
    expect(css).toContain('--cds-row-lg:48px');
    expect(css).toContain('--cds-row-md:40px');
    expect(css).toContain('--cds-row-sm:32px');
    expect(css).toContain("[data-density='normal']");
  });

  it('respects reduced motion, forced colours and print', () => {
    expect(css).toContain('@media (prefers-reduced-motion:reduce)');
    expect(css).toContain('@media (forced-colors:active)');
    expect(css).toContain('@media print');
  });
});
