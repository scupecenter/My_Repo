#!/usr/bin/env node
/**
 * System-identity gate. One code identifier (Sham), defined once in the
 * canonical contracts registry (packages/contracts/src/shared; the api
 * copy is generated at install/build time and gitignored, item 333);
 * it is never a visible name (copyright footer notice excepted). The
 * default display name is Workspace and every name that leaves the
 * server (headers, cookies, browser storage, bundle id) carries
 * Workspace. The visible UI design (sapphire) is a design profile,
 * never the identifier or the display name.
 * Historical migrations, their db/sql mirrors, archives and dated changelog
 * fragments keep their original wording and are out of scope.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const pmis = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const repo = join(pmis, '..');
const problems = [];
const read = (p) => readFileSync(p, 'utf8');

const registry = read(join(pmis, 'packages/contracts/src/shared/system-identifier.ts'));
const generatedApiCopy = join(pmis, 'apps/api/src/common/system-identifier.ts');
if (existsSync(generatedApiCopy) && read(generatedApiCopy) !== registry) {
  problems.push('generated api system-identifier copy differs from the canonical contracts registry');
}
if ((registry.match(/= 'Sham' as const/g) ?? []).length !== 1) {
  problems.push("the code identifier literal must be defined exactly once in the registry");
}
for (const derived of ["DEFAULT_DISPLAY_NAME = 'Workspace'", 'SYSTEM_ENV_PREFIX = `${SYSTEM_IDENTIFIER.toUpperCase()}_`',
  "SYSTEM_HEADER_PREFIX = 'x-workspace-'", "SYSTEM_COOKIE_PREFIX = 'workspace_'",
  "SYSTEM_STORAGE_PREFIX = 'workspace.'"]) {
  if (!registry.includes(derived)) problems.push(`registry must derive: ${derived}`);
}

const skip = [
  'pmis/apps/api/prisma/migrations/', 'pmis/db/sql/', 'pmis/docs/archive/',
  'pmis/docs/keep/', 'pmis/apps/api/test/naming-compat.test.ts',
  'pmis/tools/checks/check-system-identifier.mjs',
];
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  if (name === '.git' || name === 'node_modules') return [];
  const p = join(dir, name);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
for (const file of walk(repo)) {
  const rel = relative(repo, file);
  if (skip.some((s) => rel.startsWith(s))) continue;
  if (rel.startsWith('pmis/docs/changelog-fragments/') && !rel.includes('identity-defaults')) continue;
  let text;
  try { text = read(file); } catch { continue; }
  if (rel === 'pmis/contracts/openapi.yaml') {
    text = text.split('\n').filter((l) => !l.startsWith('    - 0.')).join('\n');
  }
  const codeSurface = rel.startsWith('pmis/apps/') || rel.startsWith('pmis/packages/')
    || rel.startsWith('pmis/contracts/') || rel.startsWith('.github/workflows/');
  if (codeSurface && (text.includes('Sham PMIS') || text.includes('Sham EPM'))) {
    problems.push(`${rel}: visible name must be Workspace, never the internal identifier`);
  }
  if (codeSurface && /x-sham-|X-Sham-|sham_session|sham_2fa|sham_dev|app\.sham\.connect/.test(text)) {
    problems.push(`${rel}: external header/cookie/bundle names must carry workspace, not the internal identifier`);
  }
  // Visible display names carry Workspace, never the bare code identifier.
  // Calendar clients show X-WR-CALNAME/X-WR-CALDESC and PRODID to the user,
  // so a bare Sham there (e.g. a calendar called "Sham My Work") is a
  // visible-name leak even though the identifier itself stays Sham in code.
  const bareVisibleName = [
    /X-WR-CAL(?:NAME|DESC):Sham\b/,
    /PRODID:-\/\/Sham\/\//,
    /\bSham My (?:Work|dates)\b/,
  ];
  if (bareVisibleName.some((re) => re.test(text))) {
    problems.push(`${rel}: visible name must be Workspace, not the bare identifier Sham`);
  }
  if (/'current', 'sham', 'executive'/.test(text) || /data-brand=.?sham/.test(text)) {
    problems.push(`${rel}: the UI design list carries sapphire, not sham`);
  }
}

const readme = read(join(repo, 'README.md'));
if (!readme.startsWith('# Telecom Asset Lifecycle Management (ALM) Platform')) problems.push('README title must stay Telecom Asset Lifecycle Management (ALM) Platform');
if (!readme.includes('Asset Lifecycle Management (ALM)')) problems.push('README must spell out Asset Lifecycle Management (ALM) at first mention');
if (readme.includes('Sham')) problems.push('README (repository description) must not carry Sham');

if (problems.length) {
  console.error(`system identity gate FAILED (${problems.length}):`);
  for (const p of problems) console.error(`- ${p}`);
  process.exit(1);
}
console.log('system identity gate: ok (one identifier definition, Workspace display default, workspace external prefixes, sapphire design, repository description without Sham)');
