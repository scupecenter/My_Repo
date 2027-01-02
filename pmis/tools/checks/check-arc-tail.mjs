#!/usr/bin/env node
// ARC-03/05/08/09/19/20 tail guard: the actual tail migrations ship with
// byte-identical mirrors and none of them reads a stored function
// definition (catalogue fill calls the live functions, readers replace
// them; the definer wrap is generated from signature metadata only).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TAIL = [
  ['202612282201_catalogue_fill_readers',
    ['cat_ui_feature', 'cat_ops_limit', 'cat_reset_table', 'cat_enum_item',
     'ui_features_seed', 'ops_limits_catalogue', 'data_reset_plan',
     'engine_steps_run', 'cat_reset_missing']],
  ['202612282202_rls_classification',
    ['cat_rls_classification', 'rls_classification_sweep', "relkind IN ('r', 'p')"]],
  ['202612282203_definer_caller_wrap',
    ['definer_caller_check_missing', 'definer_door_guard', '_arc19_core']],
];

export function staticProblems(read = (p) => readFileSync(join(root, p), 'utf8')) {
  const problems = [];
  for (const [name, needles] of TAIL) {
    const sql = read(`apps/api/prisma/migrations/${name}/migration.sql`);
    if (sql !== read(`db/sql/${name}.sql`)) problems.push(`${name} migration and mirror differ`);
    for (const needle of needles) {
      if (!sql.includes(needle)) problems.push(`${name} is missing ${needle}`);
    }
    if (/pg_get_functiondef/i.test(sql)) problems.push(`${name} reads a stored function definition`);
  }
  const guard = read('tools/checks/check-catalogue-patches.mjs');
  if (!guard.includes('12930') || !guard.includes('12939')) {
    problems.push('catalogue guard does not cover the 12930-12939 tail range');
  }
  return problems;
}

function main() {
  const problems = staticProblems();
  if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
  console.log('arc tail migrations ok');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
