#!/usr/bin/env node
// CORE-10 guard: the release workflow must ship the product.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function auditReleaseWorkflow(yml) {
  const bad = [];
  if (/\|\|\s*echo/.test(yml)) bad.push('build failures must not be swallowed with || echo');
  if (/\|\|\s*true/.test(yml)) bad.push('release steps must not swallow failures with || true');
  for (const needle of ['offline-bundle.sh build', 'release/product/api', 'release/product/web',
    'RepoDigests', 'images.json', 'REPLACE', 'verify-install', 'sha256sum -c',
    'tamper refused', 'manifest.json', 'SHA256SUMS']) {
    if (!yml.includes(needle)) bad.push(`release workflow missing: ${needle}`);
  }
  if (yml.indexOf('offline-bundle.sh build') > yml.indexOf('Manifest and checksums')) {
    bad.push('offline bundle must be built before the manifest');
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? join(fileURLToPath(new URL('.', import.meta.url)), '../../..');
  const bad = auditReleaseWorkflow(readFileSync(join(root, '.github/workflows/release.yml'), 'utf8'));
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
  console.log('check-release-workflow: OK');
}
