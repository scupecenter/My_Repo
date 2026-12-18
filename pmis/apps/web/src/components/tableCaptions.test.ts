import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// SKILLS-FIX-20261218-09: every rendered <table> carries an accessible name:
// a <caption> as its first child (usually sr-only, reusing the screen/section
// heading so no title is invented), or aria-label/aria-labelledby on the
// table itself. The shared ui/Table renders {caption && <caption>} and its
// callers pass caption. This gate scans the source so a new unnamed table
// fails here instead of reaching a screen-reader user unnamed.
function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p));
    else if (name.endsWith('.tsx') && !name.includes('.test.')) out.push(p);
  }
  return out;
}

function unnamedTables(source: string): number {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
  let unnamed = 0;
  for (const m of text.matchAll(/<table(?=[\s>])/g)) {
    const start = m.index ?? 0;
    let depth = 0;
    let end = -1;
    for (let i = start; i < text.length; i += 1) {
      if (text[i] === '{') depth += 1;
      else if (text[i] === '}') depth -= 1;
      else if (text[i] === '>' && depth === 0) { end = i + 1; break; }
    }
    const tag = text.slice(start, end);
    const after = text.slice(end, end + 200);
    if (!/aria-label(ledby)?=/.test(tag) && !/^\s*(<caption|\{caption)/.test(after)) unnamed += 1;
  }
  return unnamed;
}

describe('table captions (SKILLS-FIX-20261218-09)', () => {
  it('no rendered table in src is unnamed', () => {
    const src = join(process.cwd(), 'src');
    const bad = tsxFiles(src)
      .map((f) => ({ file: relative(src, f), unnamed: unnamedTables(readFileSync(f, 'utf8')) }))
      .filter((r) => r.unnamed > 0);
    expect(bad).toEqual([]);
  });
});
