import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { applyUpdate, canonical, decideMode, parseAirGappedBundle, pullFromFeed, sha256Hex, verifyManifest } from './updater.mjs';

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
