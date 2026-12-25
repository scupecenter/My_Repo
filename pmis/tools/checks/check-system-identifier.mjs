#!/usr/bin/env node
/**
 * System-identity gate. One code identifier (Sham), defined once in the
 * registry and its byte-identical contracts twin; the default display name
 * (Sham ALM — Asset Lifecycle Management) and every prefix are derived from
 * it. The visible UI design (sapphire) is a design profile, never the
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
  'DEFAULT_DISPLAY_NAME = `${SYSTEM_IDENTIFIER} ALM`',
  "ALM_EXPANSION = 'Asset Lifecycle Management (ALM)'",
  'SYSTEM_ENV_PREFIX = `${SYSTEM_IDENTIFIER.toUpperCase()}_`',
]) {
  if (!apiRegistry.includes(derived)) problems.push(`registry must derive: ${derived}`);
}

// The display-name default in the database: migration 999730 and its
// byte-identical mirror move ui.product_name from the previous default to
// Sham ALM, keep a custom name, and drop no guard trigger. The applied
// migration 9730 stays exactly as it was.
const almMigration = read(join(pmis, 'db/sql/999730_product_name_alm_default.sql'));
const almMirror = read(join(pmis, 'apps/api/prisma/migrations/999730_product_name_alm_default/migration.sql'));
if (almMigration !== almMirror) problems.push('migration 999730 and its db/sql mirror differ (must be byte-identical)');
if (!almMigration.includes("d constant text := 'Sham ALM'")) problems.push('migration 999730 must set the ui_product_name_public default to Sham ALM');
if (!almMigration.includes("'Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace'")) {
  problems.push('migration 999730 must move only rows still on a previous default (a custom name is kept)');
}
if (almMigration.includes('DROP TRIGGER')) problems.push('migration 999730 must not drop a guard trigger');

// Migration 999688 (folded from #4469) carries the same default on the read
// door: former defaults read as Sham ALM, a custom name is kept, its mirror
// is byte-identical and no guard trigger is dropped.
const alm688Migration = read(join(pmis, 'db/sql/999688_product_name_alm_default.sql'));
const alm688Mirror = read(join(pmis, 'apps/api/prisma/migrations/999688_product_name_alm_default/migration.sql'));
if (alm688Migration !== alm688Mirror) problems.push('migration 999688 and its db/sql mirror differ (must be byte-identical)');
if (!alm688Migration.includes("d constant text := 'Sham ALM'")) problems.push('migration 999688 must set the ui_product_name_public default to Sham ALM');
if (!alm688Migration.includes("n IN ('Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace')")) {
  problems.push('migration 999688 must read only former defaults as Sham ALM (a custom name is kept)');
}
if (alm688Migration.includes('DROP TRIGGER')) problems.push('migration 999688 must not drop a guard trigger');

// The static web surfaces carry the same default before sign-in.
const indexHtml = read(join(pmis, 'apps/web/index.html'));
if (!indexHtml.includes('<title>Sham ALM</title>')) problems.push('web index.html title must be Sham ALM');
const manifest = read(join(pmis, 'apps/web/public/manifest.webmanifest'));
if (!manifest.includes('"name": "Sham ALM"') || !manifest.includes('"short_name": "Sham ALM"')) {
  problems.push('web manifest name and short_name must be Sham ALM');
}
const serviceWorker = read(join(pmis, 'apps/web/public/sw.js'));
if (!serviceWorker.includes("showNotification('Sham ALM'")) problems.push('service worker notification title must be Sham ALM');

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
  if (text.includes('Sham PMIS')) problems.push(`${rel}: visible name must be Sham ALM, not Sham PMIS`);
  if (text.includes('Sham EPM') || text.includes('Enterprise Project Management') || /\bEPM\b/.test(text)) {
    problems.push(`${rel}: visible name must be Sham ALM (Asset Lifecycle Management), not the pre-rename EPM name`);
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
