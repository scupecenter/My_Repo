import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** UX-3 design-quality guard: source scans that keep the design scales and the right-to-left layout from drifting. Ratchets: the numbers may only go down. */
const root = join(__dirname, '..');
function sources(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (p.endsWith('.tsx') && !p.endsWith('.test.tsx')) out.push(p);
  }
  return out;
}
const classNames = () => sources(root).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)].map((m) => ({ f, c: m[1] ?? m[2] ?? '' })));

describe('design quality (UX-3)', () => {
  it('uses no physical left/right spacing or alignment classes (the layout mirrors in Arabic)', () => {
    const bad = classNames().filter(({ c }) => /(^|\s)(ml|mr|pl|pr)-\d|(^|\s)text-(left|right)(\s|$)|(^|\s)(left|right)-\d/.test(c));
    expect(bad.map((b) => b.f)).toEqual([]);
  });
  it('keeps arbitrary pixel sizes for text, spacing and gaps from growing (the scale in Tailwind is the rule)', () => {
    const n = classNames().filter(({ c }) => /(^|\s)(text|p|m|w|h|gap)[a-z]*-\[[0-9.]+px\]/.test(c)).length;
    expect(n).toBeLessThanOrEqual(37);
  });
  it('shows a failed read with QueryFallback or QueryError, never a bare Loading line, on the screens converted so far', () => {
    for (const f of ['pages/settings/DisplaySettings.tsx', 'pages/settings/InterfaceSettings.tsx', 'pages/settings/FinanceHubSettings.tsx', 'pages/settings/DataHubSettings.tsx', 'pages/settings/MapSettings.tsx', 'pages/settings/FieldPwaSettings.tsx', 'components/SiteDispatch.tsx', 'components/RecordDocuments.tsx', 'components/logs/FieldHistory.tsx', 'pages/Warehouse.tsx']) {
      const s = readFileSync(join(root, f), 'utf8');
      expect(s, f).toContain('QueryFallback');
      expect(s, f).not.toMatch(/return <p[^>]*>\{t\('common\.loading'\)\}<\/p>/);
    }
  });
  it('has no bare Loading line left: only two titled drawers keep the word, and every other read uses the shared states', () => {
    const hits = sources(root).filter((f) => !f.endsWith('components/States.tsx')).flatMap((f) => readFileSync(f, 'utf8').split('\n').filter((l) => l.includes("common.loading')}") ).map(() => f));
    expect(hits.map((h) => h.replace(root, '')).sort()).toEqual(['/components/RegisterDrawer.tsx', '/components/TaskDrawer.tsx']);
  });
});
