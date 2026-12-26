#!/usr/bin/env node
/**
 * System-identity gate. One code identifier (Sham), defined once in the
 * registry and its byte-identical contracts twin; every prefix is derived
 * from it. The default display name is the visible product name
 * (Telecom Asset Lifecycle Management (ALM) Platform), never the internal identifier. The visible UI design (sapphire) is a design profile, never the
 * identifier or the display name. Historical migrations, their db/sql
 * mirrors, archives, dated changelog fragments and dated plan documents
 * keep their original wording and are out of scope; every current surface
 * carries ALM, never the pre-rename EPM name.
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
for (const derived of [
  "DEFAULT_DISPLAY_NAME = 'Telecom Asset Lifecycle Management (ALM) Platform' as const",
  "ALM_EXPANSION = 'Asset Lifecycle Management (ALM)'",
  'SYSTEM_ENV_PREFIX = `${SYSTEM_IDENTIFIER.toUpperCase()}_`',
]) {
  if (!apiRegistry.includes(derived)) problems.push(`registry must derive: ${derived}`);
}

// Migration 999688 (folded from #4469) carries the same default on the read
// door: former defaults (including the internal-name default) read as the
// visible product name, a custom name is kept, its mirror is byte-identical,
// no guard trigger is dropped and FORCE RLS binds the identity tables.
const alm688Migration = read(join(pmis, 'db/sql/999688_product_name_alm_default.sql'));
const alm688Mirror = read(join(pmis, 'apps/api/prisma/migrations/999688_product_name_alm_default/migration.sql'));
if (alm688Migration !== alm688Mirror) problems.push('migration 999688 and its db/sql mirror differ (must be byte-identical)');
if (!alm688Migration.includes("d constant text := 'Telecom Asset Lifecycle Management (ALM) Platform'")) problems.push('migration 999688 must set the ui_product_name_public default to the visible product name, not the internal identifier');
if (!alm688Migration.includes("n IN ('Sham ALM', 'Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace')")) {
  problems.push('migration 999688 must read only former defaults as the visible product name (a custom name is kept)');
}
if (!alm688Migration.includes('FORCE ROW LEVEL SECURITY') || !alm688Migration.includes("'settings', 'settings_registry'")) {
  problems.push('migration 999688 must FORCE row-level security on settings and settings_registry');
}
if (alm688Migration.includes('DROP TRIGGER')) problems.push('migration 999688 must not drop a guard trigger');

// The static web surfaces carry the same default before sign-in.
const indexHtml = read(join(pmis, 'apps/web/index.html'));
if (!indexHtml.includes('<title>Telecom Asset Lifecycle Management (ALM) Platform</title>')) problems.push('web index.html title must be the visible product name, not the internal identifier');
const manifest = read(join(pmis, 'apps/web/public/manifest.webmanifest'));
if (!manifest.includes('"name": "Telecom Asset Lifecycle Management (ALM) Platform"') || !manifest.includes('"short_name": "Telecom ALM"')) {
  problems.push('web manifest name must be the visible product name and short_name Telecom ALM, not the internal identifier');
}
const serviceWorker = read(join(pmis, 'apps/web/public/sw.js'));
if (!serviceWorker.includes("showNotification('Telecom Asset Lifecycle Management (ALM) Platform'")) problems.push('service worker notification title must be the visible product name, not the internal identifier');
const connectManifest = read(join(pmis, 'apps/web/public/connect-mobile.webmanifest'));
for (const [surface, text] of [['web index.html', indexHtml], ['web manifest', manifest], ['connect manifest', connectManifest], ['service worker', serviceWorker]]) {
  if (text.includes('Sham')) problems.push(`${surface}: visible surface must not carry the internal identifier Sham`);
}

const skip = [
  'pmis/apps/api/prisma/migrations/', 'pmis/db/sql/', 'pmis/docs/archive/',
  'pmis/docs/keep/', 'pmis/docs/changelog-fragments/',
  'pmis/apps/api/test/naming-compat.test.ts',
  'pmis/tools/checks/check-system-identifier.mjs',
];
const datedPlan = /^pmis\/docs\/plans\/\d{4}-\d{2}-\d{2}-/;
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  if (name === '.git' || name === 'node_modules') return [];
  const p = join(dir, name);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
for (const file of walk(repo)) {
  const rel = relative(repo, file);
  if (skip.some((s) => rel.startsWith(s))) continue;
  if (datedPlan.test(rel)) continue;
  let text;
  try { text = read(file); } catch { continue; }
  if (rel === 'pmis/contracts/openapi.yaml') {
    text = text.split('\n').filter((l) => !l.startsWith('    - 0.')).join('\n');
  }
  if (text.includes('Sham PMIS')) problems.push(`${rel}: visible name must be Telecom ALM, not Sham PMIS`);
  if (text.includes('Sham EPM') || text.includes('Enterprise Project Management') || /\bEPM\b/.test(text)) {
    problems.push(`${rel}: visible name must be Telecom Asset Lifecycle Management (ALM), not the pre-rename EPM name`);
  }
  // Visible display names carry the Telecom ALM product name, never the
  // bare code identifier.
  // Calendar clients show X-WR-CALNAME/X-WR-CALDESC and PRODID to the user,
  // so a bare Sham there (e.g. a calendar called "Sham My Work") is a
  // visible-name leak even though the identifier itself stays Sham in code.
  const bareVisibleName = [
    /X-WR-CAL(?:NAME|DESC):Sham(?! ALM\b)/,
    /PRODID:-\/\/Sham(?! ALM\/\/)/,
    /\bSham My (?:Work|dates)\b/,
  ];
  if (bareVisibleName.some((re) => re.test(text))) {
    problems.push(`${rel}: visible name must be the Telecom ALM product name, not the bare identifier Sham`);
  }
  if (/'current', 'sham', 'executive'/.test(text) || /data-brand=.?sham/.test(text)) {
    problems.push(`${rel}: the UI design list carries sapphire, not sham`);
  }
}

const readme = read(join(repo, 'README.md'));
if (!readme.startsWith('# Telecom Asset Lifecycle Management (ALM) Platform')) problems.push('README title must stay Asset Lifecycle Management (ALM) Platform');
if (!readme.includes('Asset Lifecycle Management (ALM)')) problems.push('README must spell out Asset Lifecycle Management (ALM) at first mention');
if (readme.includes('Sham')) problems.push('README (repository description) must not carry Sham');

// ARCHITECTURE.md and README.md carry the full Telecom ALM sequence and the
// reverse Decommission / Refresh arrow; the ambiguous 'Both layers' wording
// and Site Hub detail in external descriptions must not return.
const architecture = read(join(repo, 'ARCHITECTURE.md'));
const sequence = [
  'Steering Committee', 'Portfolio Management', 'Direct Projects',
  'Programs - optional', 'PMO & Governance', 'Project Delivery / PMIS',
  'Asset Handover & Custody', 'Operations & Maintenance',
  'Shared Data Platform', 'Shared Intelligence',
];
let sequenceAt = -1;
for (const step of sequence) {
  const at = architecture.indexOf(step, sequenceAt + 1);
  if (at < 0) problems.push(`ARCHITECTURE.md sequence is missing or out of order at: ${step}`);
  else sequenceAt = at;
}
if ((architecture.match(/Decommission \/ Refresh/g) ?? []).length < 2) {
  problems.push('ARCHITECTURE.md must show Decommission / Refresh arrows from Operations & Maintenance to Portfolio Management and the Steering Committee');
}
if (architecture.includes('Both layers') || readme.includes('Both layers')) {
  problems.push("ARCHITECTURE.md/README.md must not use the ambiguous 'Both layers' wording");
}
for (const external of [
  'pmis/apps/api/package.json',
  'pmis/apps/web/public/manifest.webmanifest',
  'pmis/docs/changelog-fragments/2026-12-26-alm-product-identity.md',
]) {
  if (read(join(repo, external)).includes('Site Hub')) {
    problems.push(`${external}: external description must not carry Site Hub detail`);
  }
}
const c4Workspace = read(join(pmis, 'docs/architecture/c4/workspace.dsl'));
if (!c4Workspace.startsWith('workspace "Telecom ALM"')) {
  problems.push('C4 workspace must be named Telecom ALM');
}
if (c4Workspace.split('\n')[0].includes('Site Hub')) {
  problems.push('C4 workspace description must not carry Site Hub detail');
}

if (problems.length) {
  console.error(`system identity gate FAILED (${problems.length}):`);
  for (const p of problems) console.error(`- ${p}`);
  process.exit(1);
}
console.log('system identity gate: ok (one identifier definition, Telecom Asset Lifecycle Management (ALM) Platform default, sapphire design, repository description without Sham)');
