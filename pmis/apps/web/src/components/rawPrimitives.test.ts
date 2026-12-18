import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import baseline from './rawPrimitivesBaseline.json';

// TEST2-15: the ui primitives (Button, Input, Select, Textarea, Table, FormControl, SearchInput) are the
// system; raw elements outside them may only go down. A new raw button/input/select/textarea/table in a
// screen fails here, and a converted screen lowers its row in rawPrimitivesBaseline.json in the same
// change. The metric line prints raw totals against primitive imports so a run shows the usage ratio.
const PRIMITIVE_OWNERS = new Set(['Button', 'Input', 'Select', 'Textarea', 'Table', 'SearchInput', 'WideTable', 'RegisterGrid', 'DocumentsGrid', 'SiteMasterGrid', 'TaskGrid', 'TableKit', 'StandardTable', 'TableStandard', 'SitesWideTable']);
const RAW = /<(button|input|select|textarea|table)[\s>]/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx') && !p.includes('.test.')) out.push(p);
  }
  return out;
}

function rawCounts(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const f of walk('src')) {
    const norm = f.split('\\').join('/');
    if (norm.includes('src/components/ui/')) continue;
    const base = norm.split('/').pop()!.replace(/\.tsx$/, '');
    if (PRIMITIVE_OWNERS.has(base)) continue;
    const n = (readFileSync(f, 'utf8').match(RAW) ?? []).length;
    if (n > 0) found[norm] = n;
  }
  return found;
}

describe('raw ui elements only go down (use the ui primitives)', () => {
  const found = rawCounts();
  const base = baseline as Record<string, number>;
  const rawTotal = Object.values(found).reduce((a, b) => a + b, 0);
  const primitiveImports = walk('src').reduce((a, f) => a + (readFileSync(f, 'utf8').match(/from '(@\/components\/ui|\.\/ui|\.\.\/components\/ui)/g) ?? []).length, 0);
  it(`reports the metric (${rawTotal} raw elements in ${Object.keys(found).length} files, ${primitiveImports} ui primitive imports)`, () => {
    expect(rawTotal).toBeLessThanOrEqual(Object.values(base).reduce((a, b) => a + b, 0));
  });
  it('no file gains a raw button/input/select/textarea/table', () => {
    const grew = Object.entries(found).filter(([f, n]) => n > (base[f] ?? 0)).map(([f]) => f);
    expect(grew, 'use Button/Input/Select/Textarea/Table/FormControl/SearchInput from components/ui instead of a new raw element; or lower the baseline when converting').toEqual([]);
  });
  it('the baseline holds no file that no longer has a raw element', () => {
    const gone = Object.keys(base).filter((f) => !(f in found));
    expect(gone, 'remove the converted file from rawPrimitivesBaseline.json').toEqual([]);
  });
});
