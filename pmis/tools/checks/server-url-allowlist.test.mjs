import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/** server_url allowlist (99985): exact origin, fail closed, var is implicit. */
const script = join(dirname(fileURLToPath(import.meta.url)), 'server-url-allowlist.sh');
const run = (input, varUrl, allowlist) => {
  try {
    return { ok: true, out: execFileSync('bash', [script, input, varUrl, allowlist], { encoding: 'utf8' }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stderr ?? '') };
  }
};

test('explicit server_url must be an exact allowlist member', () => {
  assert.deepEqual(run('https://pmis.example.com', '', 'https://pmis.example.com, https://eu.example.com'),
    { ok: true, out: 'https://pmis.example.com' });
  assert.equal(run('https://evil.example.com', '', 'https://pmis.example.com').ok, false);
  assert.equal(run('https://pmis.example.com.evil.com', '', 'https://pmis.example.com').ok, false);
  assert.equal(run('https://sub.pmis.example.com', '', 'https://pmis.example.com').ok, false);
});

test('fail closed: no allowlist refuses an explicit input', () => {
  assert.equal(run('https://pmis.example.com', '', '').ok, false);
  assert.equal(run('https://pmis.example.com', 'https://pmis.example.com', '').ok, false);
});

test('blank input uses CONNECT_SERVER_URL, which must be listed when an allowlist exists', () => {
  assert.deepEqual(run('', 'https://pmis.example.com/', ''), { ok: true, out: 'https://pmis.example.com' });
  assert.deepEqual(run('', 'https://pmis.example.com', 'https://pmis.example.com'), { ok: true, out: 'https://pmis.example.com' });
  assert.equal(run('', 'https://other.example.com', 'https://pmis.example.com').ok, false);
  assert.deepEqual(run('', '', ''), { ok: true, out: '' });
});

test('only bare https origins pass, case and trailing slash normalised', () => {
  assert.deepEqual(run('HTTPS://PMIS.Example.COM/', '', 'https://pmis.example.com'),
    { ok: true, out: 'https://pmis.example.com' });
  for (const bad of ['http://pmis.example.com', 'https://pmis.example.com/path',
    'https://user:pass@pmis.example.com', 'https://pmis.example.com?q=1',
    'https://*.example.com', 'javascript:alert(1)']) {
    assert.equal(run(bad, '', 'https://pmis.example.com').ok, false, bad);
  }
  assert.equal(run('', '', 'not-a-url').ok, false);
});
