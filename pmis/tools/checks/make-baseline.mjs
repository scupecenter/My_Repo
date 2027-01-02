#!/usr/bin/env node
// ARC-05 baseline tooling. Generating the baseline itself needs the frozen
// integrated database, which is not in this repo; this tool is the executable
// path for that day and refuses to invent one without it:
//   DATABASE_URL=postgres://... node tools/checks/make-baseline.mjs
// It pg_dumps the schema of the verified upgraded database into
// apps/api/prisma/migrations/000000_baseline/migration.sql and writes
// folded.txt with every legacy migration name it folds, which lib-migrate.sh
// records as applied on an empty database. --check proves the tooling and
// the folded-name computation without a database.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BASELINE_DIR = join(root, 'apps/api/prisma/migrations/000000_baseline');

export function foldedNames(migrationsDir) {
  return readdirSync(migrationsDir)
    .filter((n) => /^[0-9]/.test(n) && n !== '000000_baseline' && !/^\d{12}_/.test(n))
    .sort();
}

/** Problems in a folded-name list: duplicates, timestamps folded by mistake,
 * or a list that is not in byte order (lib-migrate records it as applied). */
export function foldedNameProblems(names) {
  const problems = [];
  if (new Set(names).size !== names.length) problems.push('folded names contain duplicates');
  for (const n of names) {
    if (/^\d{12}_/.test(n)) problems.push(`timestamp migration folded into the baseline: ${n}`);
    if (n === '000000_baseline') problems.push('the baseline folds itself');
  }
  const sorted = [...names].sort();
  if (names.some((n, i) => n !== sorted[i])) problems.push('folded names are not in byte order');
  return problems;
}

/** Catalogue tables whose rows are part of the baseline seed (ARC-05). */
export const CATALOGUE_TABLES = [
  'cat_ui_feature', 'cat_ops_limit', 'cat_enum_item', 'cat_reset_table',
  'cat_setting_key', 'cat_table_grant', 'engine_step', 'settings_registry',
];

export function normalizeSchemaDump(sql) {
  return sql.split('\n')
    .filter((l) => !/^--/.test(l) && !/^\\(un)?restrict/.test(l) && !/^SET /.test(l)
      && !/^SELECT pg_catalog\.set_config/.test(l))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function main() {
  const migrationsDir = join(root, 'apps/api/prisma/migrations');
  if (process.argv.includes('--check')) {
    const names = foldedNames(migrationsDir);
    if (!names.length) { console.error('make-baseline: no legacy migrations found'); process.exit(1); }
    const problems = foldedNameProblems(names);
    if (problems.length) { problems.forEach((p) => console.error(`make-baseline: ${p}`)); process.exit(1); }
    console.log(`make-baseline tooling ok (${names.length} folded names, baseline ${existsSync(BASELINE_DIR) ? 'present' : 'not generated yet: needs the frozen integrated database'})`);
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('make-baseline: DATABASE_URL of the frozen integrated database is required; refusing to invent a baseline');
    process.exit(1);
  }
  if (existsSync(join(BASELINE_DIR, 'migration.sql'))) {
    console.error('make-baseline: 000000_baseline already exists; a baseline is frozen once, never regenerated in place');
    process.exit(1);
  }
  const dump = execFileSync('pg_dump', [url, '--schema-only', '--no-owner', '--no-privileges', '--schema=public'],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  // Catalogue seed: rows of the catalogue tables that exist in the frozen
  // database, data-only, appended after the schema so a fresh install ends
  // with the same catalogue rows as the upgraded one (ARC-05).
  const present = execFileSync('psql', [url, '-At', '-v', 'ON_ERROR_STOP=1', '-c',
    `SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND c.relname IN (${CATALOGUE_TABLES.map((t) => `'${t}'`).join(',')}) ORDER BY 1`],
    { encoding: 'utf8' }).split('\n').filter(Boolean);
  let seed = '';
  if (present.length) {
    seed = '\n-- Catalogue seed (ARC-05): rows folded from the verified upgraded database.\n'
      + normalizeSchemaDump(execFileSync('pg_dump',
        [url, '--data-only', '--no-owner', '--no-privileges', '--schema=public',
         ...present.flatMap((t) => ['--table', `public.${t}`])],
        { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
  }
  mkdirSync(BASELINE_DIR, { recursive: true });
  const baselineSql =
    '-- 000000_baseline (ARC-05): schema folded from the verified upgraded database.\n'
    + '-- Loads only into an empty database (lib-migrate.sh); folded.txt names are recorded as applied.\n'
    + normalizeSchemaDump(dump) + seed;
  writeFileSync(join(BASELINE_DIR, 'migration.sql'), baselineSql);
  writeFileSync(join(root, 'db/sql/000000_baseline.sql'), baselineSql);
  writeFileSync(join(BASELINE_DIR, 'folded.txt'), foldedNames(migrationsDir).join('\n') + '\n');
  console.log(`wrote 000000_baseline folding ${foldedNames(migrationsDir).length} migrations`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
