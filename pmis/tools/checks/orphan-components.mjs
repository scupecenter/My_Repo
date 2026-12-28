// PMO-19 CI: fail on exported web components imported only by tests (or
// never). Components living in other carriers are counted when those
// carriers merge; --baseline N ratchets: fail only above N orphans.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';

export function findOrphans(files) {
  const runtime = files.filter((f) => !f.test);
  const orphans = [];
  for (const f of runtime.filter((x) => x.path.endsWith('.tsx'))) {
    for (const m of f.text.matchAll(/export (?:function|const) ([A-Z]\w+)/g)) {
      const used = runtime.some((o) => o.path !== f.path && o.text.includes(m[1]));
      if (!used) orphans.push(`${m[1]} (${basename(f.path)})`);
    }
  }
  return orphans;
}

function main() {
  const args = process.argv.slice(2);
  const baselineAt = args.indexOf('--baseline');
  const baseline = baselineAt >= 0 ? Number(args[baselineAt + 1] ?? 0) : 0;
  const root = args.find((a) => !a.startsWith('--') && Number.isNaN(Number(a))) ?? 'pmis/apps/web/src';
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const files = walk(root)
    .filter((f) => /\.(tsx?|jsx?)$/.test(f))
    .map((f) => ({ path: f, test: /\.test\./.test(f), text: readFileSync(f, 'utf8') }));
  const orphans = findOrphans(files);
  if (orphans.length > baseline) {
    console.error(`Orphan components (${orphans.length} > baseline ${baseline}):\n` + orphans.join('\n'));
    process.exit(1);
  }
  console.log(`orphan-components: ok (${orphans.length} orphan(s), baseline ${baseline})`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
