#!/usr/bin/env node
// Medium architecture gate (C4-20261215-10..19), run from the repository root:
//   node pmis/tools/quality/check-medium-architecture.mjs
// Declared catalogs and shrink-only baselines live beside this file in
// medium-architecture-baseline.json. A new engine/report/notification folder,
// a new direct fetch in a page, a new duplicate migration number, or a new
// Prisma object without its SQL counterpart fails here until it is declared
// in the same pull request with its owner and role. Never raise a baseline.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const baseline = JSON.parse(
  readFileSync(join(ROOT, 'pmis/tools/quality/medium-architecture-baseline.json'), 'utf8'),
);
const failures = [];
const fail = (item, message) => failures.push(`C4-20261215-${item}: ${message}`);

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(relative(ROOT, path).split('\\').join('/'));
  }
  return out;
}
const read = (path) => (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), 'utf8') : '');

const apiSrc = 'pmis/apps/api/src';
const apiDirs = existsSync(join(ROOT, apiSrc))
  ? readdirSync(join(ROOT, apiSrc)).filter((n) => statSync(join(ROOT, apiSrc, n)).isDirectory())
  : [];

// 10/11/12: one engine per concern, one Report Center facade, one central
// notification unit. Every matching folder must be declared with its role.
for (const [item, pattern, declared] of [
  ['10', /engine|(^|-)ai($|-)|ask/, baseline.engineFolders],
  ['11', /report|(^|-)bi($|-)|export|board-pack|dashboard|insight/, baseline.reportFolders],
  ['12', /push|mail|notif|sms|whatsapp|telegram|webhook|message|outbound|channel/, baseline.notificationFolders],
]) {
  for (const dir of apiDirs.filter((d) => pattern.test(d))) {
    if (!(dir in declared)) fail(item, `undeclared folder ${apiSrc}/${dir}; declare its owner and role in medium-architecture-baseline.json`);
  }
}

// 12: nobody writes the notifications table directly; the central unit owns
// it. The automation journal has exactly the declared writer doors.
const apiFiles = walk(join(ROOT, apiSrc)).filter((p) => p.endsWith('.ts'));
for (const path of apiFiles) {
  if (/insert\s+into\s+(public\.)?notifications\b/i.test(read(path))) {
    fail('12', `direct INSERT INTO notifications in ${path}; send through the central notification unit`);
  }
}
for (const path of [...walk(join(ROOT, 'pmis/db/sql')), ...walk(join(ROOT, 'pmis/apps/api/prisma/migrations'))]) {
  if (!path.endsWith('.sql')) continue;
  if (/insert\s+into\s+(public\.)?automation_flow_fires\b/i.test(read(path)) && !baseline.automationFireWriters.includes(path)) {
    fail('12', `undeclared automation_flow_fires writer ${path}; fold it into the declared automation door`);
  }
}

// 13: pages go through the API clients; direct fetch and mocks only shrink.
const pageFiles = walk(join(ROOT, 'pmis/apps/web/src/pages')).filter(
  (p) => (p.endsWith('.ts') || p.endsWith('.tsx')) && !p.includes('.test.'),
);
for (const path of pageFiles) {
  if (/\bfetch\s*\(/.test(read(path)) && !baseline.fetchInPagesFiles.includes(path)) {
    fail('13', `direct fetch( in page ${path}; use the API client layer`);
  }
}
const mocks = walk(join(ROOT, 'pmis/apps/web/src')).filter((p) => p.includes('/mocks/'));
if (mocks.length > baseline.mocksFilesMax) {
  fail('13', `mocks files grew to ${mocks.length} (baseline ${baseline.mocksFilesMax}); mocks stay out of the production build and only shrink`);
}

// 14: mobile is one container with two shells. NodeNext shells import the
// emitted .js name; every such import must resolve to a .ts source, and the
// tsconfig must say NodeNext so the .js spelling stays correct.
for (const app of ['connectmobile', 'siteconnect']) {
  const base = `pmis/apps/${app}`;
  if (!existsSync(join(ROOT, base))) continue;
  const tsconfig = read(`${base}/tsconfig.json`);
  if (tsconfig && !/"moduleResolution"\s*:\s*"NodeNext"/.test(tsconfig)) {
    fail('14', `${base}/tsconfig.json is not NodeNext; .js import spellings would not resolve`);
  }
  for (const path of walk(join(ROOT, base, 'src')).filter((p) => p.endsWith('.ts'))) {
    for (const m of read(path).matchAll(/from\s+['"](\.[^'"]+)\.js['"]/g)) {
      const target = join(ROOT, path, '..', `${m[1]}.ts`);
      if (!existsSync(target)) fail('14', `${path} imports ${m[1]}.js but ${m[1]}.ts does not exist`);
    }
  }
}

// 15: settings live in the one registry; settings-named files outside
// settings/ are the declared doors only, never a second registry.
for (const path of apiFiles) {
  const name = path.split('/').pop();
  if (name.includes('settings') && !path.startsWith(`${apiSrc}/settings/`) && !baseline.settingsFilesOutsideSettings.includes(path)) {
    fail('15', `undeclared settings file outside settings/: ${path}; register its keys in the one settings registry`);
  }
}

// 17: no DashboardShare <-> Dashboard cycle. The share button lives in a
// neutral module and the shared page lives in pages/.
const dashboardShare = read('pmis/apps/web/src/components/DashboardShare.tsx');
if (/from\s+['"]@\/pages\/Dashboard['"]/.test(dashboardShare)) {
  fail('17', 'components/DashboardShare.tsx imports pages/Dashboard; SharedDashboard belongs in pages/SharedDashboard.tsx');
}

// 18: migration numbers are unique. The declared historical groups are the
// only duplicates allowed, and they only shrink as carriers renumber.
const migDir = join(ROOT, 'pmis/apps/api/prisma/migrations');
const groups = new Map();
if (existsSync(migDir)) {
  for (const name of readdirSync(migDir)) {
    const m = name.match(/^(\d+)_(.+)$/);
    if (!m) continue;
    if (!groups.has(m[1])) groups.set(m[1], []);
    groups.get(m[1]).push(m[2]);
  }
}
for (const [number, names] of groups) {
  if (names.length < 2) continue;
  const allowed = baseline.duplicateMigrationGroups[number] ?? [];
  for (const name of names) {
    if (!allowed.includes(name)) fail('18', `duplicate migration number ${number} claimed by ${name}; renumber at the owning carrier`);
  }
}

// 19: Prisma and SQL declare the same objects. Model @@map names are tables
// (CREATE TABLE), enum @@map names are types (CREATE TYPE) — an enum is not
// a missing table. New gaps fail; the declared baseline only shrinks.
const schema = read('pmis/apps/api/prisma/schema.prisma');
const sqlText = walk(join(ROOT, 'pmis/db/sql'))
  .filter((p) => p.endsWith('.sql'))
  .map(read)
  .join('\n');
const sqlTables = new Set([...sqlText.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?"?(\w+)"?/gi)].map((m) => m[1]));
const sqlTypes = new Set([...sqlText.matchAll(/CREATE TYPE (?:public\.)?"?(\w+)"?/gi)].map((m) => m[1]));
for (const block of schema.matchAll(/^model\s+\w+\s*\{([\s\S]*?)^\}/gm)) {
  const map = block[1].match(/@@map\("([^"]+)"\)/);
  if (map && !sqlTables.has(map[1]) && !baseline.prismaTablesWithoutSqlCreateTable.includes(map[1])) {
    fail('19', `Prisma model table ${map[1]} has no CREATE TABLE in pmis/db/sql; declare its source of truth`);
  }
}
for (const block of schema.matchAll(/^enum\s+\w+\s*\{([\s\S]*?)^\}/gm)) {
  const map = block[1].match(/@@map\("([^"]+)"\)/);
  if (map && !sqlTypes.has(map[1]) && !baseline.prismaEnumTypesWithoutSqlCreateType.includes(map[1])) {
    fail('19', `Prisma enum type ${map[1]} has no CREATE TYPE in pmis/db/sql; declare its source of truth`);
  }
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('medium architecture gate: PASS (C4-20261215-10..19 declared catalogs and baselines hold)');
