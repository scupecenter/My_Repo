// Drift check: the tree must match inventory.json exactly for structural
// counts, and ratchet counts must never grow. A structural change is only
// accepted when inventory.json and the C4 model are updated in the same
// pull request. Usage: node check-drift.mjs [--write] [repoRoot]
//   --write  regenerate inventory.json from the current tree (ratchet
//            baselines are kept at the lower of old and measured values).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extract, repoRoot } from './extract-structure.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const inventoryPath = join(here, 'inventory.json');
const write = process.argv.includes('--write');
const root = process.argv.find((a) => !a.startsWith('-') && a !== process.argv[0] && a !== process.argv[1]) ?? repoRoot;

const measured = extract(root);
const inventory = existsSync(inventoryPath)
  ? JSON.parse(readFileSync(inventoryPath, 'utf8'))
  : null;

if (write) {
  const ratchet = {};
  for (const [key, value] of Object.entries(measured.ratchet)) {
    const old = inventory?.ratchet?.[key];
    ratchet[key] = old === undefined ? value : Math.min(old, value);
  }
  const next = { ...measured, ratchet };
  writeFileSync(inventoryPath, `${JSON.stringify(next, null, 2)}\n`);
  console.log('inventory.json regenerated; ratchet baselines never raised.');
  process.exit(0);
}

if (!inventory) {
  console.error('inventory.json is missing; run: node check-drift.mjs --write');
  process.exit(1);
}

const problems = [];
const exactKeys = [
  'totalFiles', 'apiModuleCount', 'apiControllers', 'apiServices',
  'webPageFiles', 'webApiClientFiles', 'connectMobileFiles', 'docsFiles',
  'prismaMigrations', 'dbSqlFiles', 'openapiPaths', 'openapiOperations',
];
for (const key of exactKeys) {
  if (measured[key] !== inventory[key]) {
    problems.push(`${key}: inventory=${inventory[key]} measured=${measured[key]} (update inventory.json and workspace.dsl in the same PR)`);
  }
}
const addedModules = measured.apiModules.filter((m) => !inventory.apiModules.includes(m));
const removedModules = inventory.apiModules.filter((m) => !measured.apiModules.includes(m));
if (addedModules.length) problems.push(`API modules not in inventory/C4 model: ${addedModules.join(', ')}`);
if (removedModules.length) problems.push(`API modules in inventory but gone from tree: ${removedModules.join(', ')}`);
const addedSettings = measured.settingsControllersOutsideSettings
  .filter((p) => !inventory.settingsControllersOutsideSettings.includes(p));
if (addedSettings.length) {
  problems.push(`new settings controllers outside settings/: ${addedSettings.join(', ')}`);
}
if (measured.duplicateMigrationNumberGroups > inventory.duplicateMigrationNumberGroups) {
  problems.push(`duplicate migration number groups grew: inventory=${inventory.duplicateMigrationNumberGroups} measured=${measured.duplicateMigrationNumberGroups}`);
}
for (const [key, baseline] of Object.entries(inventory.ratchet)) {
  if (measured.ratchet[key] > baseline) {
    problems.push(`ratchet ${key} grew: baseline=${baseline} measured=${measured.ratchet[key]} (fix in the owning carrier; never raise the baseline)`);
  }
}
const dslPath = join(root, 'sham/docs/architecture/c4/workspace.dsl');
if (!existsSync(dslPath)) problems.push('sham/docs/architecture/c4/workspace.dsl is missing');

if (problems.length) {
  console.error(`Structurizr/C4 drift check FAILED (${problems.length}):`);
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}
console.log('Structurizr/C4 drift check passed: tree matches inventory.json, ratchets not grown.');
console.log(JSON.stringify(measured.ratchet));
