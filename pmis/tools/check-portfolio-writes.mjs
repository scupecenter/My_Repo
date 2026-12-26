#!/usr/bin/env node
// Portfolio single-owner guard (item 2): pmo_portfolios is the one portfolio
// model; project_portfolios is a read adapter only. Any INSERT/UPDATE/DELETE
// against project_portfolios in API source fails CI, so a second write path
// (duplicate Portfolio writes) cannot return. Reads stay allowed.
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'apps/api/src');
const writeRe = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:public\.)?project_portfolios\b/i;
const offenders = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ts') && writeRe.test(readFileSync(p, 'utf8'))) offenders.push(p.slice(root.length + 1));
  }
};
walk(src);
if (offenders.length) {
  console.error(`Portfolio guard: ${offenders.length} file(s) write project_portfolios (read adapter only; write pmo_portfolios):`);
  for (const o of offenders) console.error(`  - ${o}`);
  process.exit(1);
}
console.log('Portfolio guard: 0 writes to project_portfolios in apps/api/src (pmo_portfolios is the single write owner).');
