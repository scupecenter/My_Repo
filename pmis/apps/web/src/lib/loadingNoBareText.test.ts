import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** MO-2: a read in progress shows the content-shaped skeleton (LoadingSkeleton), never a bare "Loading..." paragraph. Source scan, so a new screen cannot bring one back. */
const root = join(__dirname, '..');
function sources(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (p.endsWith('.tsx') && !p.endsWith('.test.tsx')) out.push(p);
  }
  return out;
}

describe('loading choreography (MO-2)', () => {
  it('has no paragraph that holds only the loading text', () => {
    const bad = sources(root).filter((f) => /<p(?: className="[^"]*")?>\{t\('common\.loading'\)\}<\/p>/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
