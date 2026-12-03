import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/styles/index.css', 'utf8');
const print = css.split('@media print').slice(1).join('\n');

describe('PRINT-LAYOUTS baseline print rules', () => {
  it('hides screen-only chrome on paper', () => {
    for (const sel of ["[data-testid='tabbar']", "[data-testid='skip-link']", "[data-testid='settings-bar']", "[role='status'][aria-live]", '.no-print']) expect(print).toContain(sel);
  });
  it('opens scroll boxes, repeats table headers and keeps rows and cards whole', () => {
    expect(print).toMatch(/\.overflow-x-auto[^}]*overflow: visible !important/);
    expect(print).toContain('main thead { display: table-header-group; }');
    expect(print).toMatch(/main tr, main \.card \{ break-inside: avoid; \}/);
  });
  it('lets a windowed list print at its full height', () => {
    expect(print).toContain(".overflow-auto[style*='height']");
  });
  it('prints dark ink on white', () => {
    expect(print).toMatch(/html, body \{ background: #fff !important; color: #000 !important/);
  });
  it('the mounted elements the rules name exist in the app', () => {
    const src = (f: string) => readFileSync(f, 'utf8');
    expect(src('src/components/Toast.tsx')).toContain('aria-live="polite"');
    expect(src('src/components/BottomTabBar.tsx')).toContain('data-testid="tabbar"');
    expect(src('src/components/Shell.tsx')).toContain('data-testid="skip-link"');
  });
});
