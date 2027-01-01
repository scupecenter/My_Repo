// CORE-10: the release-workflow guard itself is executed, not just read.
// The shipped workflow must pass; each mutation that would let a broken
// or incomplete release ship must be refused by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditReleaseWorkflow } from './check-release-workflow.mjs';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const shipped = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8');

test('shipped release workflow passes the guard', () => {
  assert.deepEqual(auditReleaseWorkflow(shipped), []);
});

test('swallowed build failure (|| echo / || true) is refused', () => {
  const echoed = shipped.replace('offline-bundle.sh build', 'offline-bundle.sh build || echo skipped');
  assert.ok(auditReleaseWorkflow(echoed).some((b) => b.includes('|| echo')));
  const trued = `${shipped}\n      - run: make release || true\n`;
  assert.ok(auditReleaseWorkflow(trued).some((b) => b.includes('|| true')));
});

test('dropping a required release step is refused by name', () => {
  for (const needle of ['verify-install', 'sha256sum -c', 'manifest.json', 'SHA256SUMS', 'images.json']) {
    const broken = shipped.split(needle).join('removed-step');
    assert.ok(
      auditReleaseWorkflow(broken).some((b) => b.includes(needle)),
      `removing ${needle} must be refused`,
    );
  }
});

test('manifest before the offline bundle is refused', () => {
  const reordered = shipped
    .replace('offline-bundle.sh build', 'LATE-BUNDLE-PLACEHOLDER')
    .replace('Manifest and checksums', 'Manifest and checksums\noffline-bundle.sh build');
  assert.ok(auditReleaseWorkflow(reordered).some((b) => b.includes('before the manifest')));
});
