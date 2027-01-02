#!/usr/bin/env node
/**
 * Single source for the 16 shared contract modules (item 333).
 *
 * The canonical copy of each module lives once in
 * pmis/packages/contracts/src/shared/ (web, mobile and Connect import it
 * there). The API build keeps its installed dist/ layout, so the API tree
 * receives a generated copy at install/build time (apps/api postinstall);
 * the generated copies are gitignored and never edited or committed.
 * Editing a shared module means editing the packages/contracts copy only.
 *
 * Usage: node pmis/tools/checks/sync-contracts-shared.mjs [--check]
 *   --check  fail if a canonical file is missing, a generated copy drifts
 *            from its canonical source, or .gitignore stops covering a
 *            generated copy (a generated copy must never be committed).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// [generated api copy, canonical packages/contracts source] — repo-root relative.
export const SHARED_CONTRACTS = [
  ['pmis/apps/api/src/ask/ask-bundle.ts', 'pmis/packages/contracts/src/shared/ask-bundle.ts'],
  ['pmis/apps/api/src/ask/plc-draft-ask.rules.ts', 'pmis/packages/contracts/src/shared/plc-draft-ask.rules.ts'],
  ['pmis/apps/api/src/automation-suite/automation-suite.types.ts', 'pmis/packages/contracts/src/shared/automation-suite.types.ts'],
  ['pmis/apps/api/src/common/system-identifier.ts', 'pmis/packages/contracts/src/shared/system-identifier.ts'],
  ['pmis/apps/api/src/contract-lifecycle/contract-lifecycle.types.ts', 'pmis/packages/contracts/src/shared/contract-lifecycle.types.ts'],
  ['pmis/apps/api/src/document-lifecycle/document-engine.shared.ts', 'pmis/packages/contracts/src/shared/document-engine.shared.ts'],
  ['pmis/apps/api/src/engines/graph.ts', 'pmis/packages/contracts/src/shared/graph.ts'],
  ['pmis/apps/api/src/exports/report-calendar.types.ts', 'pmis/packages/contracts/src/shared/report-calendar.types.ts'],
  ['pmis/apps/api/src/meetings/meetings.types.ts', 'pmis/packages/contracts/src/shared/meetings.types.ts'],
  ['pmis/apps/api/src/messages/link-url.ts', 'pmis/packages/contracts/src/shared/link-url.ts'],
  ['pmis/apps/api/src/platform/ui-pref-options.ts', 'pmis/packages/contracts/src/shared/ui-pref-options.ts'],
  ['pmis/apps/api/src/qr/qr-labels.rules.ts', 'pmis/packages/contracts/src/shared/qr-labels.rules.ts'],
  ['pmis/apps/api/src/registers/quality-capa.rules.ts', 'pmis/packages/contracts/src/shared/quality-capa.rules.ts'],
  ['pmis/apps/api/src/reports/report-library.ts', 'pmis/packages/contracts/src/shared/report-library.ts'],
  ['pmis/apps/api/src/reports/report-template.ts', 'pmis/packages/contracts/src/shared/report-template.ts'],
  ['pmis/apps/api/src/wiki/wiki.types.ts', 'pmis/packages/contracts/src/shared/wiki.types.ts'],
];

export function syncContracts(root, checkOnly = false) {
  const failures = [];
  // Repo root normally; the API Docker image copies pmis/ as /src, where the
  // same manifest resolves with the pmis/ prefix stripped.
  const strip = existsSync(join(root, 'pmis/packages/contracts')) ? '' : 'pmis/';
  const at = (p) => join(root, strip && p.startsWith(strip) ? p.slice(strip.length) : p);
  const gitignore = existsSync(join(root, '.gitignore')) ? readFileSync(join(root, '.gitignore'), 'utf8') : '';
  for (const [generated, canonical] of SHARED_CONTRACTS) {
    const src = at(canonical);
    const dst = at(generated);
    if (!existsSync(src)) {
      failures.push(`canonical shared contract missing: ${canonical}`);
      continue;
    }
    if (!strip && !gitignore.split('\n').includes(generated)) {
      failures.push(`generated shared contract not gitignored (would be committed as a second source): ${generated}`);
    }
    if (checkOnly) {
      if (existsSync(dst) && !readFileSync(src).equals(readFileSync(dst))) {
        failures.push(`generated shared contract drifted from its single source: ${generated} != ${canonical}; regenerate, never edit the copy`);
      }
    } else {
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(src, dst);
    }
  }
  return failures;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Repo root (pmis/ below it) or the pmis/ folder itself as root (the API
  // Docker image copies pmis/ to /src, so this file sits at
  // /src/tools/checks/ and the root is two levels up, not three).
  const here = dirname(fileURLToPath(import.meta.url));
  const root = [resolve(here, '../../..'), resolve(here, '../..')]
    .find((c) => existsSync(join(c, 'pmis/packages/contracts'))
      || existsSync(join(c, 'packages/contracts'))) || resolve(here, '../../..');
  const checkOnly = process.argv.includes('--check');
  const failures = syncContracts(root, checkOnly);
  if (failures.length) {
    for (const f of failures) console.error('FAIL', f);
    process.exit(1);
  }
  console.log(checkOnly
    ? `contracts single-source: ok (${SHARED_CONTRACTS.length} canonical modules in packages/contracts, generated api copies gitignored)`
    : `contracts single-source: generated ${SHARED_CONTRACTS.length} api copies from packages/contracts`);
}
