#!/usr/bin/env node
/**
 * System-identity gate. One code identifier (Sham), defined once in the
 * registry and its byte-identical contracts twin; the default display name
 * (Sham ALM) and every prefix are derived from it. The visible UI design
 * (sapphire) is a design profile, never the identifier or the display name.
 * Historical migrations, their db/sql mirrors, archives, dated changelog
 * fragments and dated plan/spec notes keep their original wording and are
 * out of scope; every current file carries Sham ALM / Asset Lifecycle
 * Management (ALM), never the old EPM wording.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const pmis = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const repo = join(pmis, '..');
const problems = [];
const read = (p) => readFileSync(p, 'utf8');

const apiRegistry = read(join(pmis, 'apps/api/src/common/system-identifier.ts'));
const twin = read(join(pmis, 'packages/contracts/src/shared/system-identifier.ts'));
if (apiRegistry !== twin) problems.push('system-identifier registry and contracts twin differ (must be byte-identical)');
if ((apiRegistry.match(/= 'Sham' as const/g) ?? []).length !== 1) {
  problems.push("the code identifier literal must be defined exactly once in the registry");
}
for (const derived of ['DEFAULT_DISPLAY_NAME = `${SYSTEM_IDENTIFIER} ALM`', "ALM_EXPANSION = 'Asset Lifecycle Management (ALM)'", 'SYSTEM_ENV_PREFIX = `${SYSTEM_IDENTIFIER.toUpperCase()}_`']) {
  if (!apiRegistry.includes(derived)) problems.push(`registry must derive: ${derived}`);
}

// The two identity tests assert the historical 9730/999688 migration wording
// itself, so they are out of scope like the migrations they read.
const skip = [
  'pmis/apps/api/prisma/migrations/', 'pmis/db/sql/', 'pmis/docs/archive/',
  'pmis/docs/keep/', 'pmis/docs/plans/', 'pmis/docs/spec/',
  'pmis/apps/api/test/naming-compat.test.ts', 'pmis/apps/api/test/ui-identity.test.ts',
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
  if (rel.startsWith('pmis/docs/changelog-fragments/')) continue;
  let text;
  try { text = read(file); } catch { continue; }
  if (rel === 'pmis/contracts/openapi.yaml') {
    text = text.split('\n').filter((l) => !l.startsWith('    - 0.')).join('\n');
  }
  if (text.includes('Sham PMIS')) problems.push(`${rel}: visible name must be Sham ALM, not Sham PMIS`);
  if (text.includes('Sham EPM') || text.includes('Enterprise Project Management') || /\bEPM\b/.test(text)) {
    problems.push(`${rel}: visible name must be Sham ALM / Asset Lifecycle Management (ALM), not the old EPM wording`);
  }
  // Visible display names carry Sham ALM, never the bare code identifier.
  // Calendar clients show X-WR-CALNAME/X-WR-CALDESC and PRODID to the user,
  // so a bare Sham there (e.g. a calendar called "Sham My Work") is a
  // visible-name leak even though the identifier itself stays Sham in code.
  const bareVisibleName = [
    /X-WR-CAL(?:NAME|DESC):Sham(?! ALM\b)/,
    /PRODID:-\/\/Sham(?! ALM\/\/)/,
    /\bSham My (?:Work|dates)\b/,
  ];
  if (bareVisibleName.some((re) => re.test(text))) {
    problems.push(`${rel}: visible name must be Sham ALM, not the bare identifier Sham`);
  }
  if (/'current', 'sham', 'executive'/.test(text) || /data-brand=.?sham/.test(text)) {
    problems.push(`${rel}: the UI design list carries sapphire, not sham`);
  }
}

const readme = read(join(repo, 'README.md'));
if (!readme.startsWith('# Telecom Site Delivery Workspace')) problems.push('README title must stay Telecom Site Delivery Workspace');
if (!readme.includes('Asset Lifecycle Management (ALM)')) problems.push('README must spell out Asset Lifecycle Management (ALM) at first mention');
if (readme.includes('Sham')) problems.push('README (repository description) must not carry Sham');

if (problems.length) {
  console.error(`system identity gate FAILED (${problems.length}):`);
  for (const p of problems) console.error(`- ${p}`);
  process.exit(1);
}
console.log('system identity gate: ok (one identifier definition, Sham ALM default, sapphire design, repository description without Sham)');
