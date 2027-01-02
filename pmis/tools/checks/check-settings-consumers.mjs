#!/usr/bin/env node
// SET-03/SET-12 tail guard: the three PMO keys have an enforcement consumer
// that resolves in code (999605 door + API endpoint), the scope-choice door
// ships, and the migration mirror is byte-identical.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MIGRATION = 'apps/api/prisma/migrations/999605_settings_pmo_enforce_scopes/migration.sql';
export const MIRROR = 'db/sql/999605_settings_pmo_enforce_scopes.sql';
export const ENFORCED_KEYS = ['pmo.gate_assurance', 'pmo.value_control', 'pmo.telecom_metrics'];

export function staticProblems(read = (p) => readFileSync(join(root, p), 'utf8')) {
  const problems = [];
  const sql = read(MIGRATION);
  if (sql !== read(MIRROR)) problems.push('pmo enforce migration and mirror differ');
  for (const needle of ['pmo_setting_enforce_json', 'settings_scope_consumers_json',
    ...ENFORCED_KEYS]) {
    if (!sql.includes(needle)) problems.push(`migration is missing ${needle}`);
  }
  const svc = read('apps/api/src/platform/settings-engine.service.ts');
  for (const needle of ['pmo_setting_enforce_json', 'settings_scope_consumers_json',
    'settings_direct_readers_json']) {
    if (!svc.includes(needle)) problems.push(`settings engine service does not call ${needle}`);
  }
  return problems;
}

function main() {
  const problems = staticProblems();
  if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
  console.log('settings consumers ok');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
