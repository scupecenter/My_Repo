#!/usr/bin/env node
// ARC-20 explicit decision, enforced: area bundles mount through the generated
// registry (modules.generated.ts) into the ONE root AppModule; they are not
// split into per-domain Nest @Module classes. Reason, from the live tree:
// bundle spreads are interleaved with hand-registered controllers/providers in
// app.module.ts at load-bearing positions (route precedence, e.g.
// InvitationsController before UsersController so /users/invitations is not
// read as /users/{user_id}), and area providers inject services registered by
// other areas. Per-domain modules would reorder those routes and encapsulate
// that DI behind module imports/exports. The generated registry removes the
// hot-file import edits without either risk, provided the mounting below
// stays exact -- which this check proves on every run:
//   1. every bundle the registry exports is imported by app.module.ts from
//      the registry (no direct *.providers import bypassing it), and
//   2. every *_CONTROLLERS bundle is spread exactly once into controllers:
//      and every *_PROVIDERS bundle exactly once into providers: (DI and
//      route registration complete, nothing registered twice), and
//   3. the spread order equals the recorded order below, so a route-order
//      change is a deliberate edit of this record, never a side effect, and
//   4. no controller/provider class appears in two bundles (duplicate DI
//      token / duplicate route registration), and
//   5. app.module.ts still declares exactly one @Module with no imports:
//      array of area modules (the flat-registry decision itself).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, '..', '..', 'apps', 'api', 'src');

// Recorded mounting order (ARC-20 decision record). Adding an area means
// choosing its position in app.module.ts deliberately and recording it here
// in the same change; this check fails until both agree.
export const EXPECTED_CONTROLLER_ORDER = [
  'DESIGN48_AUTOMATION_CONTROLLERS', 'PERF_UI_CONTROLLERS', 'BI_CONTROLLERS',
  'AI_CONTROLLERS', 'DESIGN48_SURFACE_CONTROLLERS', 'AI_QAL22_CONTROLLERS',
  'AI_GOVERNANCE52_CONTROLLERS', 'SETTINGS_CONTROLLERS', 'PMO_REPORTS_CONTROLLERS',
  'ATTENDANCE_AREA_CONTROLLERS', 'PMO_FOUNDATION_CONTROLLERS',
  'SUPPORT_UPDATER_CONTROLLERS', 'CLIENT_SETUP_CONTROLLERS',
  'APPROVAL_ENGINE_CONTROLLERS', 'GOVERNANCE_CONTROLLERS', 'METHODOLOGY_CONTROLLERS', 'PMO_RISK_CONTROLLERS',
  'ERP_SYNC_CONTROLLERS', 'JIRA_SYNC_CONTROLLERS', 'PMO_BUNDLE_CONTROLLERS',
  'GIS_AREA_CONTROLLERS', 'CONTRACTORS_CONTROLLERS', 'REPORTS_CONTROLLERS',
  'PMO_EXPORTS_CONTROLLERS', 'RELATIONS_CONTROLLERS',
];
export const EXPECTED_PROVIDER_ORDER = [
  'DESIGN48_AUTOMATION_PROVIDERS', 'PERF_UI_PROVIDERS', 'AI_PROVIDERS',
  'DESIGN48_SURFACE_PROVIDERS', 'AI_QAL22_PROVIDERS', 'AI_GOVERNANCE52_PROVIDERS',
  'BI_PROVIDERS', 'PMO_REPORTS_PROVIDERS', 'ATTENDANCE_AREA_PROVIDERS',
  'PMO_FOUNDATION_PROVIDERS', 'CLIENT_SETUP_PROVIDERS',
  'SUPPORT_UPDATER_PROVIDERS', 'PMO_RISK_PROVIDERS',
  'APPROVAL_ENGINE_PROVIDERS', 'GOVERNANCE_PROVIDERS', 'METHODOLOGY_PROVIDERS', 'METHODOLOGY_LINKAGE_PROVIDERS', 'ERP_SYNC_PROVIDERS', 'JIRA_SYNC_PROVIDERS',
  'PMO_BUNDLE_PROVIDERS', 'GIS_AREA_PROVIDERS', 'CONTRACTORS_PROVIDERS',
  'REPORTS_PROVIDERS', 'PMO_EXPORTS_PROVIDERS', 'RELATIONS_PROVIDERS',
];

export function exportedBundles(generatedText) {
  return [...generatedText.matchAll(/export \{ ([^}]+) \};/g)]
    .flatMap((m) => m[1].split(',').map((s) => s.trim()).filter(Boolean));
}

export function registryImports(appText) {
  const m = appText.match(/import \{([^}]+)\} from '\.\/modules\.generated';/);
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
}

export function spreadOrder(appText, kind) {
  const controllersAt = appText.indexOf('controllers: [');
  const providersAt = appText.indexOf('providers: [', controllersAt);
  const segment = kind === 'CONTROLLERS'
    ? appText.slice(controllersAt, providersAt)
    : appText.slice(providersAt);
  return [...segment.matchAll(new RegExp(`\\.\\.\\.([A-Z0-9_]+_${kind})`, 'g'))].map((m) => m[1]);
}

/** Top-level class identifiers of every exported bundle array in one file. */
export function bundleIdentifiers(text) {
  const out = [];
  for (const m of text.matchAll(/export const ([A-Z0-9_]+_(?:CONTROLLERS|PROVIDERS))\s*(?::[^=]+)?=\s*\[/g)) {
    let depth = 1; let i = m.index + m[0].length; const start = i;
    while (i < text.length && depth > 0) {
      if (text[i] === '[' || text[i] === '{') depth += 1;
      else if (text[i] === ']' || text[i] === '}') depth -= 1;
      i += 1;
    }
    const body = text.slice(start, i - 1).replace(/\/\/[^\n]*/g, ' ');
    // Split at top-level commas only; object providers ({provide, useFactory,
    // inject}) are one entry and contribute no bare class identifier.
    const entries = []; let d = 0; let cur = '';
    for (const ch of body) {
      if (ch === '[' || ch === '{' || ch === '(') d += 1;
      if (ch === ']' || ch === '}' || ch === ')') d -= 1;
      if (ch === ',' && d === 0) { entries.push(cur); cur = ''; } else cur += ch;
    }
    entries.push(cur);
    for (const e of entries) {
      const id = e.trim();
      if (/^[A-Z][A-Za-z0-9]*$/.test(id)) out.push({ bundle: m[1], id });
    }
  }
  return out;
}

export function mountingProblems({ generated, app, bundleTexts }) {
  const problems = [];
  const exported = exportedBundles(generated);
  const imported = registryImports(app);
  for (const name of exported) {
    if (!imported.includes(name)) problems.push(`${name} is exported by modules.generated.ts but not imported by app.module.ts`);
  }
  for (const name of imported) {
    if (!exported.includes(name)) problems.push(`${name} is imported from modules.generated.ts but not exported there`);
  }
  if (/from '\.\/[^']*\.providers'/.test(app) || /from '\.\/[^']*\.module-providers'/.test(app)) {
    problems.push('app.module.ts imports a bundle directly, bypassing the generated registry (ARC-20)');
  }
  const orders = [
    ['CONTROLLERS', EXPECTED_CONTROLLER_ORDER],
    ['PROVIDERS', EXPECTED_PROVIDER_ORDER],
  ];
  for (const [kind, expected] of orders) {
    const actual = spreadOrder(app, kind);
    const want = exported.filter((n) => n.endsWith(`_${kind}`));
    for (const name of want) {
      const n = actual.filter((a) => a === name).length;
      if (n !== 1) problems.push(`${name} is spread ${n} times into ${kind.toLowerCase()}: (must be exactly once)`);
    }
    for (const name of actual) {
      if (!want.includes(name)) problems.push(`${name} is spread into ${kind.toLowerCase()}: but is not in the generated registry`);
    }
    if (actual.join(',') !== expected.join(',')) {
      problems.push(`${kind.toLowerCase()} mounting order differs from the recorded ARC-20 order; `
        + `record the deliberate new order in check-module-mounting.mjs (actual: ${actual.join(', ')})`);
    }
  }
  const seen = new Map();
  for (const text of bundleTexts) {
    for (const { bundle, id } of bundleIdentifiers(text)) {
      if (seen.has(id)) problems.push(`${id} appears in both ${seen.get(id)} and ${bundle} (duplicate DI token / route registration)`);
      else seen.set(id, bundle);
    }
  }
  if ((app.match(/@Module\(/g) ?? []).length !== 1) {
    problems.push('app.module.ts must declare exactly one @Module (flat generated registry decision, ARC-20)');
  }
  if (/\n\s+imports:\s*\[/.test(app)) {
    problems.push('app.module.ts gained an imports: array; per-domain modules need a new ARC-20 decision record');
  }
  return problems;
}

function main() {
  const bundleTexts = [];
  for (const area of readdirSync(SRC, { withFileTypes: true })) {
    if (!area.isDirectory()) continue;
    for (const file of readdirSync(join(SRC, area.name))) {
      if (file.endsWith('.providers.ts') || file.endsWith('.module-providers.ts')) {
        bundleTexts.push(readFileSync(join(SRC, area.name, file), 'utf8'));
      }
    }
  }
  const problems = mountingProblems({
    generated: readFileSync(join(SRC, 'modules.generated.ts'), 'utf8'),
    app: readFileSync(join(SRC, 'app.module.ts'), 'utf8'),
    bundleTexts,
  });
  if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
  console.log('module mounting ok (generated registry, recorded order, no duplicate bundle class)');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
