// PMO-19 CI: fail on exported web components imported only by tests (or never).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
const root = process.argv[2] ?? 'pmis/apps/web/src';
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(root).filter((f) => /\.(tsx?|jsx?)$/.test(f));
const runtime = files.filter((f) => !/\.test\./.test(f));
const orphans = [];
for (const f of runtime.filter((f) => f.endsWith('.tsx'))) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/export (?:function|const) ([A-Z]\w+)/g)) {
    const used = runtime.some((o) => o !== f && readFileSync(o, 'utf8').includes(m[1]));
    if (!used) orphans.push(`${m[1]} (${basename(f)})`);
  }
}
if (orphans.length) { console.error('Orphan components:\n' + orphans.join('\n')); process.exit(1); }
console.log('orphan-components: ok');
