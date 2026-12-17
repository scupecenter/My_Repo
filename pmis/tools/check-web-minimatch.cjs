#!/usr/bin/env node
// GHSA-g3hv-75wg-m249 affects minimatch >=7.0.0 and <11.0.1.
// Check every lockfile copy, not only the root package, without installing dependencies.
const assert = require('node:assert/strict');
const path = require('node:path');
const lock = require(path.join(__dirname, '../apps/web/package-lock.json'));
let count = 0;
for (const [name, pkg] of Object.entries(lock.packages)) {
  if (!name.endsWith('/minimatch')) continue;
  count++;
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(pkg.version);
  assert(m, `Unrecognized minimatch version at ${name}` + '\n');
  const [, major, minor, patch] = m.map(Number);
  const affected = major >= 7 && (major < 11 || (major === 11 && minor === 0 && patch < 1));
  assert(!affected, `${name}@${pkg.version} is affected by GHSA-g3hv-75wg-m249` + '\n');
}
assert(count > 0, 'No minimatch package found, re-evaluate this check');
process.stdout.write(`PASS: ${count} web minimatch copies outside the affected range` + '\n');
