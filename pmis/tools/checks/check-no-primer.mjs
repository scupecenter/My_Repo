#!/usr/bin/env node
/**
 * TEST2-17 guard: the former Primer foundation must not return through an old
 * carrier merged without restacking onto current main. Carbon is the
 * foundation; a stored `primer` design value only reads as carbon
 * (normalizeBrand / the API identity service), and those compatibility spots
 * are the exact allowlist below. Migrations and changelog history are not
 * scanned: they record what was, they do not render anything.
 */
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const AREAS = ['apps/web/src', 'apps/api/src', 'packages', 'design'];
const ALLOW = new Set([
  'apps/web/src/lib/brands.ts',
  'apps/web/src/lib/brands.test.ts',
  'apps/web/src/styles/tokens.css',
  'apps/web/src/components/ui/CARBON.md',
  'apps/api/src/settings/ui-identity.service.ts',
  'apps/web/src/api/schema.d.ts', // generated contract; historical design description only
  'design/tokens.css',
]);
const SKIP = /(^|\/)(node_modules|dist)(\/|$)|package-lock\.json$|i18n\/(ar|en)\.json$/;

export function primerHits(root = ROOT) {
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const rel = relative(root, full).split('\\').join('/');
      if (SKIP.test(rel)) continue;
      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue; // never follow links out of the tree
      if (st.isDirectory()) { walk(full); continue; }
      if (!st.isFile()) continue;
      const real = realpathSync(full);
      if (real !== resolve(root) && !real.startsWith(resolve(root) + sep)) continue; // containment guard (CodeQL)
      if (!/\.(ts|tsx|css|md|json|yaml|yml)$/.test(name)) continue;
      if (ALLOW.has(rel)) continue;
      const text = readFileSync(real, 'utf8');
      text.split('\n').forEach((line, i) => {
        if (/primer/i.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 160)}`);
      });
    }
  };
  for (const area of AREAS) walk(join(root, area));
  return hits;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hits = primerHits();
  if (hits.length) {
    console.error('Primer must not return (restack the carrier onto current main; Carbon is the foundation):');
    for (const h of hits) console.error(`  ${h}`);
    process.exit(1);
  }
  console.log('no-primer: ok (only the stored-value compatibility spots name it)');
}
