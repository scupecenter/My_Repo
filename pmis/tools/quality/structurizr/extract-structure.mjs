// Static structure extraction for the Structurizr/C4 drift check.
// Node only, no dependencies, never executes repository code.
// Usage: node extract-structure.mjs [repoRoot]  (prints inventory JSON)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
export const repoRoot = process.argv.slice(2).find((a) => !a.startsWith('-')) ?? join(here, '..', '..', '..', '..');

const SKIP_DIRS = new Set(['.git', 'node_modules']);
// The tool's own files are excluded so the inventory never counts itself.
const SELF_PREFIXES = [
  'pmis/docs/architecture/c4/',
  'pmis/tools/quality/structurizr/',
  'structurizr-c4-reports/',
];

function listFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(root, full).split(sep).join('/'));
    }
  };
  walk(root);
  return out.filter((p) => !SELF_PREFIXES.some((prefix) => p.startsWith(prefix))).sort();
}

function countFilesContaining(root, files, needle) {
  let count = 0;
  for (const file of files) {
    if (readFileSync(join(root, file), 'utf8').includes(needle)) count += 1;
  }
  return count;
}

function countFilesMatching(root, files, pattern) {
  let count = 0;
  for (const file of files) {
    if (pattern.test(readFileSync(join(root, file), 'utf8'))) count += 1;
  }
  return count;
}

export function extract(root = repoRoot) {
  const files = listFiles(root);
  const under = (prefix) => files.filter((p) => p.startsWith(prefix));
  const apiSrc = under('pmis/apps/api/src/');
  const apiModules = [...new Set(
    apiSrc.filter((p) => p.split('/').length > 5).map((p) => p.split('/')[4]),
  )].sort();
  const webPages = under('pmis/apps/web/src/pages/');
  const dbSql = under('pmis/db/sql/').filter((p) => p.endsWith('.sql'));
  const migrationNumbers = new Map();
  for (const file of dbSql) {
    const match = file.match(/^pmis\/db\/sql\/(\d+)/);
    if (match) migrationNumbers.set(match[1], (migrationNumbers.get(match[1]) ?? 0) + 1);
  }
  const openapi = readFileSync(join(root, 'pmis/contracts/openapi.yaml'), 'utf8');
  const tsApi = apiSrc.filter((p) => p.endsWith('.ts'));
  const tsPages = webPages.filter((p) => /\.tsx?$/.test(p));
  return {
    totalFiles: files.length,
    apiModules,
    apiModuleCount: apiModules.length,
    apiControllers: apiSrc.filter((p) => p.endsWith('.controller.ts')).length,
    apiServices: apiSrc.filter((p) => p.endsWith('.service.ts')).length,
    webPageFiles: webPages.length,
    webApiClientFiles: under('pmis/apps/web/src/api/').length,
    connectMobileFiles: files.filter((p) => p.includes('connectmobile')).length,
    docsFiles: under('pmis/docs/').length,
    prismaMigrations: files.filter(
      (p) => p.includes('prisma/migrations/') && p.endsWith('.sql'),
    ).length,
    dbSqlFiles: dbSql.length,
    duplicateMigrationNumberGroups: [...migrationNumbers.values()]
      .filter((n) => n > 1).length,
    openapiPaths: (openapi.match(/^ {2}\/[^:]*:/gm) ?? []).length,
    openapiOperations: (openapi.match(/^ {4}(?:get|post|put|patch|delete|options|head):/gm) ?? []).length,
    settingsControllersOutsideSettings: apiSrc
      .filter((p) => p.endsWith('settings.controller.ts') && !p.includes('/settings/'))
      .sort(),
    // Ratchet counts: only shrink. fetchInPageFiles counts a direct fetch
    // call only (word-boundary fetch(), the medium architecture gate's
    // measure), never refetch() and friends.
    ratchet: {
      rawQueryFiles: countFilesContaining(root, tsApi, '$queryRaw'),
      rawExecuteFiles: countFilesContaining(root, tsApi, '$executeRaw'),
      dbServiceFiles: countFilesContaining(root, tsApi, 'DbService'),
      fetchInPageFiles: countFilesMatching(root, tsPages, /\bfetch\(/),
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${JSON.stringify(extract(), null, 2)}\n`);
}
