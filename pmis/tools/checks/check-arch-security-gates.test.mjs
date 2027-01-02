import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const gate = join(dirname(fileURLToPath(import.meta.url)), 'check-arch-security-gates.mjs');

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'arch-gates-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, dirname(rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return spawnSync(process.execPath, [gate], {
    env: { ...process.env, ARCH_GATES_ROOT: root }, encoding: 'utf8',
  });
}

test('clean tree passes', () => {
  const r = fixture({
    '.gitleaks.toml': '[extend]\nuseDefault = true\n\n[allowlist]\nregexes = [\'\'\'synthetic\'\'\']\n',
    'pmis/apps/api/src/a.ts': 'export const f = async () => { try { return 1; } catch (e) { throw e; } };\n',
    'pmis/apps/api/test/a.test.ts': 'import { expect, it } from "vitest"; it("works", () => expect(1 + 1).toBe(2));\n',
  });
  assert.equal(r.status, 0, r.stderr);
});

test('gitleaks path allowlist fails (item 29 negative)', () => {
  const r = fixture({ '.gitleaks.toml': '[allowlist]\npaths = [\'\'\'pmis/apps/api/test/.*\'\'\']\n' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /gitleaks-path-allowlist/);
});

test('admin password fallback fails (item 30 negative)', () => {
  const r = fixture({ 'pmis/tools/walkthrough/seed.cjs': "const h = process.env.WALK_ADMIN_PASSWORD ?? 'literal-pass';\n" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /password-fallback/);
});

test('generated password fallback passes', () => {
  const r = fixture({ 'pmis/tools/install/x.sh': 'PW=${ROOT_PASSWORD:-$(openssl rand -hex 24)}\n' });
  assert.equal(r.status, 0, r.stderr);
});

test('new silent catch fails, baselined count passes, stale baseline fails (item 35)', () => {
  const src = { 'pmis/apps/api/src/a.ts': 'export const f = () => p.catch(() => undefined);\n' };
  assert.equal(fixture(src).status, 1);
  const ok = fixture({ ...src, 'pmis/tools/checks/arch-security-baseline.txt': 'silent-catch:pmis/apps/api/src/a.ts:1\n' });
  assert.equal(ok.status, 0, ok.stderr);
  const stale = fixture({ ...src, 'pmis/tools/checks/arch-security-baseline.txt': 'silent-catch:pmis/apps/api/src/a.ts:2\n' });
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /below baseline/);
});

test('tautology and skipped tests fail (item 36 negative)', () => {
  const r = fixture({ 'pmis/apps/api/test/a.test.ts': 'it("x", () => expect(true).toBe(true));\nit.skip("y", () => {});\n' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /weak-test/);
});
