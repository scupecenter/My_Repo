#!/usr/bin/env node
// Hot-file registry and restack planner. Most merge conflicts come from a few
// files every carrier touches: the assembled changelog, generated diagrams,
// append-only ledgers, lockfiles, the API contract and the Prisma schema.
// Each registered file has one no-loss resolution, so a conflict is settled
// by rule, never by dropping a side:
//   fragment  one small file per change; assembled at merge time, so carriers
//             never edit the assembled file itself (editing it is a violation)
//   generated regenerated from its sources at merge time; the regenerated
//             output wins, hand edits to it do not
//   union     append-only ledger; .gitattributes merge=union keeps both sides
//   serialize one carrier at a time; resolve keeping both sides' entries
//             (contract version bumped once, schema models all kept)
//   lockfile  regenerated from package.json; never hand-merged
// Modes:
//   node pmis/tools/checks/hot-files.mjs --check < changed-files.txt
//     Report hot files in a change; exit 1 if the assembled changelog is
//     edited directly instead of adding a fragment.
//   node pmis/tools/checks/hot-files.mjs --plan --merging 10 --file carriers.json
//     carriers.json: [{number, base?, files: [...]}]. Prints the carriers
//     that must restack after #10 merges (only those sharing a hot file with
//     it, plus changes stacked on them) and the ones left untouched: no
//     carrier is restacked, rechecked or rewritten without a hot-file reason.
//   node pmis/tools/checks/hot-files.mjs --self-check
//     Every registered path exists and every union file carries its
//     merge=union driver in .gitattributes. Runs in CI.
// Add --json to --check/--plan for automation. See docs/ops/merge-batching.md.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIAGRAMS = 'node pmis/tools/quality/architecture/generate-diagrams.mjs';

export const HOT_FILES = [
  { path: 'pmis/CHANGELOG.md', kind: 'fragment-assembled', resolution: 'fragment',
    action: 'do not edit CHANGELOG.md in a carrier; add one file under pmis/docs/changelog-fragments/ and assemble at merge with node pmis/tools/assemble-changelog.mjs' },
  { pattern: /^pmis\/docs\/changelog-fragments\/[^/]+\.md$/, kind: 'fragment', resolution: 'fragment',
    action: 'one fragment per change; assembled into CHANGELOG.md at merge time' },
  { path: 'pmis/docs/reference/relations-map.md', kind: 'generated', resolution: 'regenerate', regen: DIAGRAMS,
    action: 'foreign-key appendix is generated from the migrations; regenerate at merge, keep hand-written sections from both sides' },
  { path: 'pmis/docs/architecture/merged-system.md', kind: 'generated', resolution: 'regenerate', regen: DIAGRAMS,
    action: 'generated from the C4 export; regenerate at merge, never hand-merge' },
  { path: 'pmis/docs/architecture/full-system.md', kind: 'generated', resolution: 'regenerate', regen: DIAGRAMS,
    action: 'generated from full-system.components.json; regenerate at merge, never hand-merge' },
  { path: 'pmis/docs/reference/migration-reservations.md', kind: 'ledger', resolution: 'union',
    action: 'append-only claim ledger; union merge keeps both sides, then check-migration-reservations.mjs proves one number one owner' },
  { path: 'pmis/tools/checks/identity-baseline.txt', kind: 'ledger', resolution: 'union',
    action: 'append-only baseline; union merge keeps both sides' },
  { path: 'pmis/tools/checks/db-grants-baseline.txt', kind: 'ledger', resolution: 'union',
    action: 'append-only baseline; union merge keeps both sides' },
  { path: 'pmis/tools/checks/dead-web-exports-baseline.txt', kind: 'ledger', resolution: 'union',
    action: 'append-only baseline; union merge keeps both sides, a cleanup deletes its row in the same change' },
  { pattern: /(^|\/)package-lock\.json$/, kind: 'lockfile', resolution: 'regenerate',
    regen: 'npm install --package-lock-only (in the lockfile directory)',
    action: 'regenerate from package.json at merge; never hand-merge a lockfile' },
  { path: 'pmis/contracts/openapi.yaml', kind: 'contract', resolution: 'serialize',
    action: 'generated bundle of contracts/paths/<area>.yaml (gen-manifests.mjs); edit the area file and regenerate, never hand-merge' },
  { path: 'pmis/apps/api/prisma/schema.prisma', kind: 'schema', resolution: 'serialize',
    action: 'keep every model and field from both sides; the migration mirrors decide, the schema follows' },
  { path: 'pmis/db/sql/app_grants.sql', kind: 'grants', resolution: 'serialize',
    action: 'keep every REVOKE from both sides; check-db-grants.mjs proves the result' },
  { path: 'pmis/apps/api/src/app.module.ts', kind: 'module-registry', resolution: 'serialize',
    action: 'area bundles come from modules.generated.ts (gen-modules.mjs); keep both sides registrations, never drop a controller/provider' },
  { path: 'pmis/apps/api/src/modules.generated.ts', kind: 'generated', resolution: 'regenerate', regen: 'node pmis/tools/checks/gen-modules.mjs',
    action: 'generated area bundle registry; regenerate from the *.providers.ts files, never hand-merge' },
  { path: 'pmis/apps/web/src/i18n/ar.json', kind: 'i18n', resolution: 'serialize',
    action: 'generated bundle of i18n/ar/<area>.json (gen-manifests.mjs); edit the area file and regenerate' },
  { path: 'pmis/apps/web/src/i18n/en.json', kind: 'i18n', resolution: 'serialize',
    action: 'generated bundle of i18n/ar/<area>.json (gen-manifests.mjs); edit the area file and regenerate' },
  { path: 'pmis/apps/web/src/api/schema.d.ts', kind: 'generated', resolution: 'regenerate', regen: 'regenerate from pmis/contracts/openapi.yaml',
    action: 'generated API types; regenerate from the contract, never hand-merge' },
  { pattern: /-baseline\.json$/, kind: 'baseline', resolution: 'serialize',
    action: 'JSON baseline; keep entries from both sides, never union-merge JSON' },
];

export function classify(path) {
  const clean = path.replace(/^\.\//, '');
  return HOT_FILES.find((h) => (h.path ? h.path === clean : h.pattern.test(clean))) ?? null;
}

export function checkChanged(paths) {
  const violations = [];
  const hot = [];
  for (const path of paths.map((p) => p.trim()).filter(Boolean)) {
    const entry = classify(path);
    if (!entry) continue;
    hot.push({ path, kind: entry.kind, resolution: entry.resolution, action: entry.action, regen: entry.regen ?? null });
    if (entry.kind === 'fragment-assembled') {
      violations.push(`${path}: ${entry.action}`);
    }
  }
  return { hot, violations };
}

export function planRestack(carriers, merging) {
  const byNumber = new Map(carriers.map((c) => [c.number, c]));
  if (!byNumber.has(merging)) throw new Error(`merging carrier ${merging} is not in the carrier list`);
  const mergingHot = new Set((byNumber.get(merging).files ?? []).filter((f) => classify(f)));
  const hotFiles = [...mergingHot]
    .map((path) => ({
      path,
      carriers: carriers.filter((c) => (c.files ?? []).includes(path)).map((c) => c.number).sort((a, b) => a - b),
    }))
    .filter((h) => h.carriers.length > 1)
    .sort((a, b) => a.path.localeCompare(b.path));
  const affected = new Set();
  for (const c of carriers) {
    if (c.number === merging) continue;
    if ((c.files ?? []).some((f) => mergingHot.has(f))) affected.add(c.number);
  }
  // Changes stacked on an affected carrier restack with it; nothing else does.
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of carriers) {
      if (c.number !== merging && c.base && affected.has(c.base) && !affected.has(c.number)) {
        affected.add(c.number);
        grew = true;
      }
    }
  }
  const rest = carriers.map((c) => c.number).filter((n) => n !== merging && !affected.has(n));
  return {
    merging,
    hotFiles,
    affected: [...affected].sort((a, b) => a - b),
    untouched: rest.sort((a, b) => a - b),
  };
}

function selfCheck() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const attributes = readFileSync(join(root, '.gitattributes'), 'utf8');
  const problems = [];
  for (const entry of HOT_FILES) {
    if (!entry.path) continue;
    if (!existsSync(join(root, entry.path))) problems.push(`registered hot file missing: ${entry.path}`);
    if (entry.resolution === 'union' && !attributes.includes(`${entry.path} merge=union`)) {
      problems.push(`${entry.path} needs a merge=union line in .gitattributes`);
    }
  }
  return problems;
}

function main(argv) {
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const json = argv.includes('--json');
  try {
    if (argv.includes('--self-check')) {
      const problems = selfCheck();
      if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
      console.log(`hot-files self-check: ok (${HOT_FILES.length} registered patterns)`);
      return;
    }
    if (argv.includes('--check')) {
      const paths = argv.filter((a) => !a.startsWith('--'));
      const input = paths.length ? paths : readFileSync(0, 'utf8').split('\n');
      const result = checkChanged(input);
      if (json) console.log(JSON.stringify(result));
      else {
        for (const h of result.hot) console.log(`hot ${h.kind} ${h.path}: ${h.action}`);
        for (const v of result.violations) console.error(`violation: ${v}`);
        if (!result.hot.length) console.log('no hot files in this change');
      }
      process.exit(result.violations.length ? 1 : 0);
    }
    if (argv.includes('--plan')) {
      const merging = Number(opt('--merging', ''));
      if (!Number.isInteger(merging) || merging <= 0) throw new Error('--plan needs --merging <number>');
      const carriers = JSON.parse(readFileSync(opt('--file', 0), 'utf8'));
      const plan = planRestack(carriers, merging);
      if (json) console.log(JSON.stringify(plan));
      else {
        for (const h of plan.hotFiles) console.log(`hot ${h.path}: carriers ${h.carriers.join(' ')}`);
        console.log(`restack after #${merging} merges: ${plan.affected.join(' ') || 'none'}`);
        console.log(`untouched: ${plan.untouched.join(' ') || 'none'}`);
      }
      return;
    }
    console.error('usage: hot-files.mjs --check | --plan --merging N --file carriers.json | --self-check [--json]');
    process.exit(2);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
