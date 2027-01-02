import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Owned design-system guard: one semantic token set, two surfaces (executive for
 * dashboard/reports, operational for registers/settings/forms), Radix + Tailwind.
 * The Dashboard is an executive surface inside the system, not an exception.
 * Presentation only, so the seven colour/identity profiles (the six switchable
 * designs plus the carbon colour profile), light/dark, the status colours,
 * IBM Plex Sans Arabic and RTL all keep working exactly as before.
 */
const css = readFileSync(join(__dirname, 'carbon.css'), 'utf8');
const tokens = readFileSync(join(__dirname, 'tokens.css'), 'utf8');
const index = readFileSync(join(__dirname, 'index.css'), 'utf8');
const brands = readFileSync(join(__dirname, '..', 'lib', 'brands.ts'), 'utf8');

describe('owned presentation (one token set, executive + operational surfaces)', () => {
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

  it('covers PMO, the dashboard, every table surface, forms and the collective filter', () => {
    for (const sel of ["[data-testid='page-pmo']",
      '[data-table-standard]', '.gx-head', '.gx-row',
      "[data-testid='unified-filter']", "[data-testid='filter-popover']",
      "[data-testid='filter-tree']", "[data-carbon='form']", "[data-carbon='form-dialog']",
      "[data-carbon='segmented-control']", "[data-carbon='underline-nav']",
      "[data-testid='tile-map']"]) {
      expect(css, sel).toContain(sel);
    }
    // the dashboard is inside the system as the executive surface: scoped rules
    // name it, and no exclusion wording remains
    expect(css).toContain("[data-testid='page-dashboard']");
    expect(css).not.toContain('outside this');
    expect(css).not.toContain('never in it');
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

  it('dashboard tabs follow the executive surface; the pipeline keeps its own drawing', () => {
    expect(css).toContain("[data-testid='page-dashboard'],[data-surface]) [role='tablist']");
    expect(css).not.toContain('.pipe .st');
    expect(css).toContain(":where([data-carbon='underline-nav']) button[aria-pressed='true']");
  });

  it('defines the two surfaces from the one token set, colours shared, geometry apart', () => {
    for (const name of ['--surface-bg', '--surface-card-bg', '--surface-text',
      '--surface-border', '--surface-accent', '--surface-focus-ring',
      '--surface-state-done-fg', '--surface-state-late-bg', '--surface-font']) {
      expect(tokens, name).toContain(`${name}:var(--`);
    }
    expect(tokens).toContain('[data-surface=operational]');
    expect(tokens).toContain('[data-surface=executive]');
    const exec = tokens.slice(tokens.indexOf('[data-surface=executive]'));
    // executive: soft corners + light shadow from the shared scales
    expect(exec).toContain('--surface-radius-card:var(--radius-6)');
    expect(exec).toContain('--surface-shadow-card:var(--shadow-sm)');
    // a surface never redefines a colour or a status meaning
    expect(exec).not.toMatch(/--(done|open|wait|late|lock|accent|ink|bg|card):/);
    const oper = tokens.slice(tokens.indexOf('[data-surface=operational]'), tokens.indexOf('[data-surface=executive]'));
    expect(oper).toContain('--surface-radius-card:var(--radius-3)');
    expect(oper).toContain('--surface-shadow-card:none');
  });

  it('respects reduced motion, forced colours and print', () => {
    expect(css).toContain('@media (prefers-reduced-motion:reduce)');
    expect(css).toContain('@media (forced-colors:active)');
    expect(css).toContain('@media print');
  });
});
