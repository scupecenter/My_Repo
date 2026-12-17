#!/usr/bin/env node
// Advisory-specific regression floors, not a substitute for an up-to-date scan.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
function atLeast(version, floor) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  const a = version.split('.').map(Number), b = floor.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
  return true;
}
assert(!atLeast('4.6.5', '4.6.6'));
assert(atLeast('4.6.6', '4.6.6'));
assert(!atLeast('7.9.9', '8.0.0'));
assert(atLeast('8.0.2', '8.0.0'));
assert(!atLeast('8.0.0-rc.1', '8.0.0'));
let checked = 0;
for (const app of ['api', 'web']) {
  const lock = JSON.parse(fs.readFileSync(path.join(__dirname, `../apps/${app}/package-lock.json`), 'utf8'));
  const found = new Set();
  for (const [name, pkg] of Object.entries(lock.packages)) {
    const dep = name.endsWith('/zod') ? 'zod' : name.endsWith('/deepmerge-ts') ? 'deepmerge-ts' : null;
    if (!dep) continue;
    found.add(dep);
    const floor = dep === 'zod' ? '4.6.6' : '8.0.0';
    assert(atLeast(pkg.version, floor), `${app}: ${name}@${pkg.version} is below reviewed security floor ${floor}` + '\n');
    process.stdout.write(`${app}: ${name}@${pkg.version} >= ${floor}` + '\n');
    checked++;
  }
  assert(found.has('zod'), `${app}: expected zod lock entry missing` + '\n');
  if (app === 'api') assert(found.has('deepmerge-ts'), 'api: expected Prisma config dependency missing');
}
process.stdout.write(`PASS: ${checked} resolved dependency copies meet the reviewed floors` + '\n');
