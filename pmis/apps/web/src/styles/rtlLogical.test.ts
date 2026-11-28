import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });
}
// physical-side utilities that would not mirror in Arabic
const PHYSICAL = /className="[^"]*(?:^|\s)(?:ml|mr|pl|pr|text-left|text-right)-?[0-9a-z\[]*(?=\s|")/;

describe('N-036 logical properties and adaptive columns', () => {
  it('no component uses a physical left/right class', () => {
    const bad = [...files('src/components'), ...files('src/pages')].filter((f) => PHYSICAL.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
  it('the stylesheet gives table cells a minimum width and wrapping', () => {
    const css = readFileSync('src/styles/index.css', 'utf8');
    expect(css).toMatch(/table th,table td\{min-width:4\.5rem;overflow-wrap:anywhere\}/);
  });
});
