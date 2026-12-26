import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { applyUpdate, canonical, claimSettings, configFromEnv, decideMode, parseAirGappedBundle, pollOnce, pullFromFeed, serveHost, sha256Hex, verifyManifest } from './updater.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const pkg = Buffer.from('package-bytes-v2');
function manifest(over = {}) {
  const m = { version: '2.0.0', released_at: '2026-12-24T00:00:00Z', package_url: 'pkg.bin', package_sha256: sha256Hex(pkg), package_size: pkg.length, min_node: '24.0.0', min_postgres: '16', ...over };
  m.signature = sign(null, Buffer.from(canonical(m), 'utf8'), privateKey).toString('base64');
  return m;
}
const config = (over = {}) => ({ mode: 'manual_approve', approvedVersion: '2.0.0', currentVersion: '1.0.0', publicKeyPem: pub, requireBackup: true, allowAirgappedImport: true,
  commands: { backup: ['backup'], migrateExpand: ['expand'], apply: ['apply'], restart: ['restart'], health: ['health'], migrateContract: ['contract'], restore: ['restore'] }, ...over });
const deps = (failAt = null) => { const calls = []; const events = [];
  return { calls, events, probe: async () => ({ node: '24.1.0', postgres: '16.2', freeBytes: 10 ** 9 }),
    audit: async () => {}, report: async (e) => events.push(e),
    exec: async (argv) => { calls.push(argv[0]); if (argv[0] === failAt) throw new Error(`${argv[0]} boom`); return { code: 0, out: '', err: '' }; } }; };

test('acceptance 1: unsigned, forged and older manifests are refused', async () => {
  const unsigned = manifest(); delete unsigned.signature;
  assert.throws(() => verifyManifest(unsigned, pub), /unsigned/);
  const forged = manifest(); forged.version = '9.9.9';
  assert.throws(() => verifyManifest(forged, pub), /does not verify/);
  const older = manifest({ version: '0.9.0' });
  await assert.rejects(() => applyUpdate({ config: config(), manifest: older, pkg, deps: deps() }), /anti-rollback/);
  const d = deps();
  await assert.rejects(() => applyUpdate({ config: config(), manifest: manifest(), pkg: Buffer.from('tampered-bytes!!'), deps: d }), /size|SHA-256/);
  assert.deepEqual(d.calls, []); // nothing on the host changed
});

test('acceptance 2: pull update and air-gapped import succeed in expand->health->contract order', async () => {
  const m = manifest();
  const fetchFn = async (url) => String(url).endsWith('manifest.json')
    ? { ok: true, json: async () => m } : { ok: true, arrayBuffer: async () => pkg.buffer.slice(pkg.byteOffset, pkg.byteOffset + pkg.length) };
  const pulled = await pullFromFeed(config({ feedUrl: 'https://updates.example.test/manifest.json' }), { fetch: fetchFn });
  const d1 = deps();
  const rec = await applyUpdate({ config: config(), manifest: pulled.manifest, pkg: await pulled.fetchPackage(), deps: d1 });
  assert.equal(rec.state, 'succeeded');
  assert.deepEqual(d1.calls, ['backup', 'expand', 'apply', 'restart', 'health', 'contract']);
  assert.deepEqual(d1.events, ['updater.started', 'updater.succeeded']);

  const bundle = JSON.stringify({ manifest: m, package_base64: pkg.toString('base64') });
  const parsed = parseAirGappedBundle(bundle, config());
  const d2 = deps();
  assert.equal((await applyUpdate({ config: config(), manifest: parsed.manifest, pkg: parsed.pkg, deps: d2 })).state, 'succeeded');
  assert.throws(() => parseAirGappedBundle(bundle, config({ allowAirgappedImport: false })), /switched off/);
});

test('acceptance 3: boot/health failure rolls back automatically from the backup', async () => {
  const d = deps();
  // health fails once (new version), then succeeds for the restored previous version
  let healthCalls = 0; const base = d.exec;
  d.exec = async (argv) => { if (argv[0] === 'health' && ++healthCalls === 1) { d.calls.push('health'); throw new Error('health boom'); } return base(argv); };
  await assert.rejects(() => applyUpdate({ config: config(), manifest: manifest(), pkg, deps: d }), /health boom/);
  assert.deepEqual(d.calls, ['backup', 'expand', 'apply', 'restart', 'health', 'restore', 'restart', 'health']);
  assert.ok(d.events.includes('updater.failed') && d.events.includes('updater.rolled_back'));
});

test('mode off never applies; auto applies only inside the window', () => {
  assert.equal(decideMode(config({ mode: 'off' }), manifest()).action, 'none');
  assert.equal(decideMode(config({ mode: 'manual_approve', approvedVersion: null }), manifest()).action, 'await_approval');
  const night = new Date('2026-12-24T02:00:00');
  assert.equal(decideMode(config({ mode: 'auto_in_window', maintenanceWindow: { start: '01:00', end: '05:00' } }), manifest(), night).action, 'apply');
  assert.equal(decideMode(config({ mode: 'auto_in_window', maintenanceWindow: { start: '01:00', end: '05:00' } }), manifest(), new Date('2026-12-24T12:00:00')).action, 'await_window');
});

test('acceptance 4: compatibility gates Node, PostgreSQL and free disk', async () => {
  const { checkCompatibility } = await import('./updater.mjs');
  assert.throws(() => checkCompatibility(manifest(), { node: '20.0.0', postgres: '16', freeBytes: 10 ** 9 }), /Node/);
  assert.throws(() => checkCompatibility(manifest(), { node: '24.0.0', postgres: '14', freeBytes: 10 ** 9 }), /Postgres/);
  assert.throws(() => checkCompatibility(manifest(), { node: '24.0.0', postgres: '16', freeBytes: 1 }), /free space/);
  assert.equal(checkCompatibility(manifest(), { node: '24.0.0', postgres: '16', freeBytes: 10 ** 9 }).ok, true);
});

test('acceptance 5: destructive SQL in expand/migrate is refused; contract may drop', async () => {
  const { assertNonDestructive } = await import('./updater.mjs');
  assert.throws(() => assertNonDestructive('DROP TABLE t;', 'expand'), /destructive/);
  assert.throws(() => assertNonDestructive('ALTER TABLE t DROP COLUMN c;', 'migrate'), /destructive/);
  assert.throws(() => assertNonDestructive('DELETE FROM t;', 'expand'), /destructive/);
  assert.doesNotThrow(() => assertNonDestructive('DELETE FROM t WHERE id = 1;', 'expand'));
  assert.doesNotThrow(() => assertNonDestructive('DROP TABLE t;', 'contract'));
});

test('acceptance 6: sequence anti-rollback and channel mismatch are refused', async () => {
  const { assertNotRollback } = await import('./updater.mjs');
  assert.throws(() => assertNotRollback(manifest({ sequence: 5 }), '1.0.0', { currentSequence: 5 }), /sequence/);
  assert.throws(() => assertNotRollback(manifest({ sequence: 4 }), '1.0.0', { currentSequence: 5 }), /sequence/);
  assert.doesNotThrow(() => assertNotRollback(manifest({ sequence: 6 }), '1.0.0', { currentSequence: 5 }));
  assert.throws(() => assertNotRollback(manifest({ channel: 'beta' }), '1.0.0', { channel: 'stable' }), /channel/);
});

test('acceptance 7: one .shamupd tar file imports with the same verification; traversal refused', async () => {
  const { writeTar, readTar } = await import('./updater.mjs');
  const artifact = writeTar([['app.txt', 'v2']]);
  const m = manifest({ package_file: 'artifact.tar', package_sha256: sha256Hex(artifact), package_size: artifact.length });
  const bundle = writeTar([['manifest.json', JSON.stringify(m)], ['artifact.tar', artifact]]);
  const parsed = parseAirGappedBundle(bundle, config());
  assert.equal(parsed.manifest.version, '2.0.0');
  assert.equal(parsed.pkg.length, artifact.length);
  assert.throws(() => parseAirGappedBundle(bundle, config({ allowAirgappedImport: false })), /switched off/);
  assert.throws(() => readTar(writeTar([['../evil.txt', 'x']])), /unsafe path/);
});

test('acceptance 8: staged apply backs up, switches current, contracts after health; unhealthy rolls back', async () => {
  const { writeTar } = await import('./updater.mjs');
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = mkdtempSync(join(tmpdir(), 'sham-updater-'));
  mkdirSync(join(root, 'current'), { recursive: true });
  writeFileSync(join(root, 'current', 'app.txt'), 'v1');
  const expandSql = 'CREATE TABLE IF NOT EXISTS t (id int);';
  const contractSql = 'DROP TABLE IF EXISTS old_t;';
  const artifact = writeTar([['app.txt', 'v2'], ['migrations/expand.sql', expandSql], ['migrations/contract.sql', contractSql]]);
  const m = manifest({ package_sha256: sha256Hex(artifact), package_size: artifact.length, sequence: 7,
    migrations: [{ phase: 'expand', file: 'expand.sql', sha256: sha256Hex(Buffer.from(expandSql)) },
      { phase: 'contract', file: 'contract.sql', sha256: sha256Hex(Buffer.from(contractSql)) }] });
  const order = [];
  const stagedDeps = (healthy) => ({
    probe: async () => ({ node: '24.1.0', postgres: '16.2', freeBytes: 10 ** 9 }),
    audit: async () => {}, exec: async () => ({ code: 0, out: '', err: '' }),
    migrationRunner: async (phase) => { order.push(phase); },
    restart: async () => { order.push('restart'); },
    health: async () => { order.push('health'); if (!healthy) throw new Error('unhealthy'); return true; },
  });
  const cfg = config({ installDir: root, staged: true, commands: {}, currentSequence: 6, healthUrl: '' });
  const rec = await applyUpdate({ config: cfg, manifest: m, pkg: artifact, deps: stagedDeps(true) });
  assert.equal(rec.state, 'succeeded');
  assert.deepEqual(order, ['expand', 'restart', 'health', 'contract']);
  assert.equal(readFileSync(join(root, 'current', 'app.txt'), 'utf8'), 'v2');
  assert.ok(existsSync(join(root, 'updater-state.json')));

  // Unhealthy new release: automatic rollback restores the previous files.
  const root2 = mkdtempSync(join(tmpdir(), 'sham-updater-'));
  mkdirSync(join(root2, 'current'), { recursive: true });
  writeFileSync(join(root2, 'current', 'app.txt'), 'v1');
  let healthCalls = 0;
  const d2 = stagedDeps(true);
  d2.health = async () => { if (++healthCalls === 1) throw new Error('unhealthy'); return true; };
  await assert.rejects(
    () => applyUpdate({ config: { ...cfg, installDir: root2 }, manifest: m, pkg: artifact, deps: d2 }),
    /unhealthy/);
  assert.equal(readFileSync(join(root2, 'current', 'app.txt'), 'utf8'), 'v1');
});

test('host claim: screen settings from the API drive the host, current_version included', async () => {
  const claim = async () => ({ ok: true, json: async () => ({ settings: { mode: 'manual_approve', feed_url: 'https://updates.example.test/manifest.json', approved_version: '2.0.0', current_version: '1.5.0', signing_public_key: pub, require_backup: true, channel: 'stable' } }) });
  const out = await claimSettings(config({ apiUrl: 'https://pmis.example.test', reportToken: 'host-token', currentVersion: '1.0.0' }), { fetch: claim });
  assert.equal(out.mode, 'manual_approve');
  assert.equal(out.approvedVersion, '2.0.0');
  assert.equal(out.currentVersion, '1.5.0'); // claimed, not the stale host file value
  assert.equal(out.feedUrl, 'https://updates.example.test/manifest.json');
});

test('negative: host claim refused (wrong token) and unconfigured host stop the poll', async () => {
  const refused = async () => ({ ok: false, status: 403, json: async () => ({}) });
  await assert.rejects(() => claimSettings(config({ apiUrl: 'https://pmis.example.test', reportToken: 'wrong' }), { fetch: refused }), /host claim refused/);
  await assert.rejects(() => claimSettings(config({ reportToken: 'x' }), { fetch: refused }), /apiUrl is not configured/);
  await assert.rejects(() => claimSettings(config({ apiUrl: 'https://pmis.example.test' }), { fetch: refused }), /reportToken is not configured/);
});

test('negative: check_only mode (folded from #4409) reports availability and never applies, even when approved', async () => {
  const m = manifest();
  assert.equal(decideMode(config({ mode: 'check_only', approvedVersion: '2.0.0' }), m).action, 'check_only');
  const claim = async (url) => {
    const u = String(url);
    if (u.endsWith('/updater/claim')) return { ok: true, json: async () => ({ settings: { mode: 'check_only', feed_url: 'https://updates.example.test/manifest.json', approved_version: '2.0.0', signing_public_key: pub, require_backup: true } }) };
    if (u.endsWith('manifest.json')) return { ok: true, json: async () => m };
    return { ok: true, arrayBuffer: async () => pkg.buffer.slice(pkg.byteOffset, pkg.byteOffset + pkg.length) };
  };
  const d = deps();
  const out = await pollOnce(config({ apiUrl: 'https://pmis.example.test', reportToken: 'host-token', mode: 'off', approvedVersion: '' }), { ...d, fetch: claim });
  assert.equal(out.status, 'available');
  assert.deepEqual(d.calls, []); // nothing on the host changed
});

test('host poll: screen settings + approval claimed from the API drive the apply; mode off applies nothing', async () => {
  const m = manifest();
  const claim = (mode) => async (url) => {
    const u = String(url);
    if (u.endsWith('/updater/claim')) return { ok: true, json: async () => ({ settings: { mode, feed_url: 'https://updates.example.test/manifest.json', approved_version: '2.0.0', signing_public_key: pub, require_backup: true } }) };
    if (u.endsWith('manifest.json')) return { ok: true, json: async () => m };
    return { ok: true, arrayBuffer: async () => pkg.buffer.slice(pkg.byteOffset, pkg.byteOffset + pkg.length) };
  };
  const host = config({ apiUrl: 'https://pmis.example.test', reportToken: 'host-token', mode: 'off', approvedVersion: '' });
  const off = await pollOnce(host, { ...deps(), fetch: claim('off') });
  assert.equal(off.status, 'off');
  const d = deps();
  const out = await pollOnce(host, { ...d, fetch: claim('manual_approve') });
  assert.equal(out.status, 'succeeded');
  assert.deepEqual(d.calls, ['backup', 'expand', 'apply', 'restart', 'health', 'contract']);
});

test('host link (from #4409/#4418, narrowed): loopback + token only, /check is pollOnce so screen mode off applies nothing', async () => {
  assert.throws(() => serveHost(config({ reportToken: 'host-token' }), { host: '0.0.0.0', port: 0 }), /loopback-only/);
  assert.throws(() => serveHost(config({ reportToken: '' }), { port: 0 }), /requires the host token/);
  const claimOff = async (url) => String(url).endsWith('/updater/claim')
    ? { ok: true, json: async () => ({ settings: { mode: 'off' } }) }
    : { ok: false, status: 500, json: async () => ({}) };
  const server = serveHost(
    config({ apiUrl: 'https://pmis.example.test', reportToken: 'host-token', mode: 'off' }),
    { port: 0, deps: { ...deps(), fetch: claimOff } });
  try {
    await new Promise((res) => server.once('listening', res));
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/status`)).status, 401); // no token
    assert.equal((await fetch(`${base}/status`, { headers: { 'x-updater-token': 'wrong-token!' } })).status, 401);
    const auth = { 'x-updater-token': 'host-token' };
    const st = await (await fetch(`${base}/status`, { headers: auth })).json();
    assert.equal(st.currentVersion, '1.0.0');
    const chk = await (await fetch(`${base}/check`, { method: 'POST', headers: auth })).json();
    assert.equal(chk.status, 'off'); // claimed screen mode off: nothing applied
    assert.equal((await fetch(`${base}/apply`, { method: 'POST', headers: auth })).status, 404); // no bypass
  } finally {
    await new Promise((res) => server.close(res));
  }
});

test('host env overrides (from #4409/#4418): activation values from env file, empty never clobbers', () => {
  const out = configFromEnv(
    { UPDATER_API_URL: 'https://pmis.example.test', UPDATER_REPORT_TOKEN: 'host-token', UPDATER_MODE: '' },
    { mode: 'check_only', apiUrl: 'https://old.example.test' });
  assert.equal(out.apiUrl, 'https://pmis.example.test');
  assert.equal(out.reportToken, 'host-token');
  assert.equal(out.mode, 'check_only');
});
