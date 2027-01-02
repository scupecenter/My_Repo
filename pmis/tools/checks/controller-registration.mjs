// PMO-18 CI: fail if any @Controller class in src is not registered in app.module.ts.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const root = process.argv[2] ?? 'pmis/apps/api/src';
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const moduleText = readFileSync(join(root, 'app.module.ts'), 'utf8');
const missing = [];
for (const f of walk(root).filter((f) => f.endsWith('.controller.ts'))) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/@Controller\([\s\S]*?\)\s*export class (\w+)/g)) {
    if (!moduleText.includes(m[1])) missing.push(`${m[1]} (${f})`);
  }
}
if (missing.length) { console.error('Unregistered controllers:\n' + missing.join('\n')); process.exit(1); }
console.log('controller-registration: ok');
