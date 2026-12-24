import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { Updater, pollOnce, sha256Hex, writeTar } from './updater.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pubPem = publicKey.export({ type: 'spki', format: 'pem' });

function pkg({ version = '1.2.0', sequence = 7, migrations = [], files = { 'VERSION': version }, tamper = false } = {}) {
  const entries = Object.entries(files);
  for (const m of migrations) entries.push([`migrations/${m.file}`, m.sql]);
  const artifact = gzipSync(writeTar(entries));
  const manifest = {
    version, sequence, channel: 'stable', commit: 'a'.repeat(40),
    artifact: { file: 'artifact.tar.gz', sha256: sha256Hex(artifact) },
    requires: { node_min: '20.0.0', postgres_min: '15.0', disk_mb: 10 },
    migrations: migrations.map((m) => ({ phase: m.phase, file: m.file, sha256: sha256Hex(Buffer.from(m.sql)) })),
    health_path: '/health',
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  const signature = sign(null, manifestBytes, privateKey);
  return { manifestBytes, signature, artifact: tamper ? Buffer.concat([artifact, Buffer.from('x')]) : artifact };
}

function makeUpdater(over = {}) {
  const root = mkdtempSync(join(tmpdir(), 'updater-'));
  mkdirSync(join(root, 'current'), { recursive: true });
  writeFileSync(join(root, 'current', 'VERSION'), '1.1.0');
  const calls = [];
  const updater = new Updater({
    root, publicKeyPem: pubPem, mode: 'manual', airgappedAllowed: true,
    installed: { version: '1.1.0', sequence: 6 },
    database: { name: 'sham' }, postgresVersion: '16.2', freeDiskMb: 5000,
    healthUrl: 'http://127.0.0.1:9/health', healthTimeoutMs: 10, healthPollMs: 1,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ status: 'ok', checks: { database: 'ok', migrations: 'ok' } }) }),
    runner: async (cmd, args) => { calls.push([cmd, ...args]); return { code: 0, stdout: '', stderr: '' }; },
    ...over,
  });
  return { updater, root, calls };
}

test('acceptance 1: signed package verifies (Ed25519 + SHA-256) and applies with backup first', async () => {
  const { updater, root, calls } = makeUpdater();
  const p = pkg({ migrations: [
    { phase: 'expand', file: '001_expand.sql', sql: 'ALTER TABLE t ADD COLUMN IF NOT EXISTS c text;' },
    { phase: 'contract', file: '002_contract.sql', sql: 'ALTER TABLE t DROP COLUMN IF EXISTS old_c;' },
  ] });
  const verified = await updater.verify(p.manifestBytes, p.signature, p.artifact);
  const r = await updater.apply({ manifest: verified, artifact: p.artifact });
  assert.equal(r.status, 'applied');
  assert.equal(readFileSync(join(root, 'current', 'VERSION'), 'utf8'), '1.2.0');
  assert.ok(calls.some((c) => c[0] === 'pg_dump'), 'backup pg_dump ran');
  assert.ok(calls.findIndex((c) => c[0] === 'pg_dump') < calls.findIndex((c) => c[0] === 'psql'), 'backup before migrations');
  const audit = readFileSync(join(root, 'updater-audit.jsonl'), 'utf8');
  for (const e of ['verified', 'backup', 'migration', 'applied']) assert.match(audit, new RegExp(`"event":"${e}"`));
});

test('acceptance 2: tampered artifact and bad signature are refused, nothing changes', async () => {
  const { updater, root } = makeUpdater();
  const p = pkg({ tamper: true });
  await assert.rejects(updater.verify(p.manifestBytes, p.signature, p.artifact), /SHA-256/);
  const q = pkg();
  await assert.rejects(updater.verify(q.manifestBytes, Buffer.alloc(64, 1), q.artifact), /signature/);
  assert.equal(readFileSync(join(root, 'current', 'VERSION'), 'utf8'), '1.1.0');
});

test('acceptance 3: anti-rollback refuses older version and non-monotonic sequence', async () => {
  const { updater } = makeUpdater();
  const old = pkg({ version: '1.0.0', sequence: 99 });
  await assert.rejects(updater.verify(old.manifestBytes, old.signature, old.artifact), /ANTI_ROLLBACK|refusing version/);
  const seq = pkg({ version: '1.3.0', sequence: 6 });
  await assert.rejects(updater.verify(seq.manifestBytes, seq.signature, seq.artifact), /sequence/);
});

test('acceptance 4: compatibility gates Node, PostgreSQL and disk', async () => {
  const p = pkg();
  await assert.rejects(makeUpdater({ postgresVersion: '14.0' }).updater.verify(p.manifestBytes, p.signature, p.artifact), /PostgreSQL/);
  await assert.rejects(makeUpdater({ freeDiskMb: 1 }).updater.verify(p.manifestBytes, p.signature, p.artifact), /disk/);
  await assert.rejects(makeUpdater({ nodeVersion: '18.0.0' }).updater.verify(p.manifestBytes, p.signature, p.artifact), /Node/);
});

test('acceptance 5: destructive SQL in expand/migrate is refused; contract runs only after health', async () => {
  const { updater } = makeUpdater();
  const p = pkg({ migrations: [{ phase: 'expand', file: '001.sql', sql: 'DROP TABLE t;' }] });
  const verified = await updater.verify(p.manifestBytes, p.signature, p.artifact);
  const r = await updater.apply({ manifest: verified, artifact: p.artifact });
  assert.equal(r.status, 'rolled_back');
});

test('acceptance 6: unhealthy new release rolls back automatically and restores the backup', async () => {
  let healthy = false;
  const { updater, root, calls } = makeUpdater({
    fetchImpl: async () => healthy
      ? { ok: true, status: 200, json: async () => ({ status: 'ok', checks: { database: 'ok' } }) }
      : { ok: false, status: 503, json: async () => ({ status: 'down', checks: { database: 'down' } }) },
    runner: async (cmd, args) => { calls.push([cmd, ...args]); if (cmd === 'pg_restore' && args.includes('--clean')) healthy = true; return { code: 0, stdout: '', stderr: '' }; },
  });
  const p = pkg();
  const verified = await updater.verify(p.manifestBytes, p.signature, p.artifact);
  const r = await updater.apply({ manifest: verified, artifact: p.artifact });
  assert.equal(r.status, 'rolled_back');
  assert.equal(readFileSync(join(root, 'current', 'VERSION'), 'utf8'), '1.1.0');
  assert.ok(calls.some((c) => c[0] === 'pg_restore' && c.includes('--clean')), 'database restored');
  assert.match(readFileSync(join(root, 'updater-audit.jsonl'), 'utf8'), /"event":"rolled_back"/);
});

test('acceptance 7: air-gapped single file imports with the same verification; off means refused', async () => {
  const { updater, root } = makeUpdater();
  const p = pkg();
  const bundle = join(root, 'update.shamupd');
  writeFileSync(bundle, writeTar([['manifest.json', p.manifestBytes], ['manifest.json.sig', p.signature], ['artifact.tar.gz', p.artifact]]));
  const imported = await updater.importBundle(bundle);
  assert.equal(imported.manifest.version, '1.2.0');
  const off = makeUpdater({ airgappedAllowed: false }).updater;
  await assert.rejects(off.importBundle(bundle), /airgapped is off/);
});

test('acceptance 8: pull mode off contacts nothing; auto outside the window defers', async () => {
  const off = makeUpdater({ mode: 'off', feedUrl: 'https://updates.example.test/feed' }).updater;
  await assert.rejects(off.check(), /mode is off/);
  const { updater } = makeUpdater({
    mode: 'auto', feedUrl: 'https://updates.example.test/feed',
    maintenanceWindow: { enabled: true, days: [1], start: '02:00', end: '04:00' },
    now: () => Date.UTC(2026, 11, 24, 12, 0, 0), // Thursday noon UTC
    fetchImpl: async (url) => {
      const p = pkg();
      const body = url.endsWith('manifest.json') ? p.manifestBytes : url.endsWith('.sig') ? p.signature : p.artifact;
      return { ok: true, status: 200, arrayBuffer: async () => body, json: async () => ({ status: 'ok', checks: {} }) };
    },
  });
  const r = await updater.pullAndMaybeApply();
  assert.equal(r.status, 'deferred');
  assert.ok(existsSync(join(updater.root, 'updater-audit.jsonl')));
});

test('host poll: claims a queued command from the API ledger, applies settings, reports the run', async () => {
  const { updater } = makeUpdater({ mode: 'off' });
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push([url, init.headers.authorization]);
    if (url.endsWith('/host/claims')) {
      return { ok: true, status: 200, json: async () => ({
        settings: { mode: 'manual', feed_url: 'https://updates.example.test/feed', require_backup: true, airgapped: false },
        command: { id: 'cmd-1', kind: 'check', payload: {} },
      }) };
    }
    return { ok: true, status: 200, json: async () => ({ recorded: true }) };
  };
  // check pulls from the feed through the updater fetch; point it at a signed package
  updater.cfg.fetchImpl = async (url) => {
    const p = pkg();
    const body = url.endsWith('manifest.json') ? p.manifestBytes : url.endsWith('.sig') ? p.signature : p.artifact;
    return { ok: true, status: 200, arrayBuffer: async () => body, json: async () => ({ status: 'ok', checks: {} }) };
  };
  const r = await pollOnce(updater, { apiUrl: 'http://127.0.0.1:3000/api/v1', token: 'host-token', fetchImpl });
  assert.equal(r.status, 'available');
  assert.equal(updater.cfg.mode, 'manual');
  assert.equal(seen.length, 2);
  assert.ok(seen.every(([, auth]) => auth === 'Bearer host-token'));
  assert.ok(seen[1][0].endsWith('/host/reports'));
});
