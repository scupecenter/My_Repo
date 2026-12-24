#!/usr/bin/env node
/**
 * On-Prem Pull Updater (items 118-123, decision 559): a host service OUTSIDE the API.
 * It only ever PULLS: a signed manifest + package from updater.feed_url, or one
 * air-gapped bundle file imported by the customer admin. Nothing inbound is
 * opened, no vendor connection is accepted, and a package that is unsigned,
 * forged, corrupted (SHA-256) or older than the installed version
 * (anti-rollback) is refused before anything on the host changes.
 *
 * Apply order is fixed: compatibility (Node/Postgres/free space) -> full
 * backup -> expand migrations -> apply package -> restart -> /health probe ->
 * contract migrations. Any failure after the backup restores the backup,
 * restarts the previous version and probes /health again (automatic rollback).
 * Every step is appended to a JSONL audit log and, when configured, reported
 * to the API (updater.available/started/succeeded/failed/rolled_back).
 *
 * Zero dependencies: Node >= 24 standard library only (Ed25519 via node:crypto).
 */
import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { appendFile, mkdir, readFile, statfs, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const UPDATER_EVENTS = ['updater.available', 'updater.started', 'updater.succeeded', 'updater.failed', 'updater.rolled_back'];
export const UPDATER_MODES = ['off', 'manual_approve', 'auto_in_window'];

/** Deterministic JSON (sorted keys) — the exact bytes the vendor signs. */
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

export function sha256Hex(buf) { return createHash('sha256').update(buf).digest('hex'); }

/** Numeric dotted-version compare: -1 older, 0 same, 1 newer. Non-numeric parts compare as text after numbers. */
export function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/); const pb = String(b).split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '0'; const y = pb[i] ?? '0';
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : null; const ny = /^\d+$/.test(y) ? Number(y) : null;
    if (nx !== null && ny !== null) return nx < ny ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

const MANIFEST_FIELDS = ['version', 'released_at', 'package_sha256', 'package_size'];
export function validateManifestShape(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('manifest is not an object');
  for (const f of MANIFEST_FIELDS) if (m[f] === undefined || m[f] === null || m[f] === '') throw new Error(`manifest is missing ${f}`);
  if (!/^\d+\.\d+\.\d+([.-][0-9A-Za-z.-]+)?$/.test(String(m.version))) throw new Error('manifest version is not a dotted version');
  if (!/^[0-9a-f]{64}$/.test(String(m.package_sha256))) throw new Error('manifest package_sha256 is not a SHA-256 hex digest');
  if (!Number.isSafeInteger(m.package_size) || m.package_size <= 0) throw new Error('manifest package_size must be a positive integer');
  return m;
}

/**
 * Verify the Ed25519 signature over canonical(manifest without signature).
 * Unsigned or forged manifests throw; there is no "continue anyway" path.
 */
export function verifyManifest(manifest, publicKeyPem) {
  validateManifestShape(manifest);
  if (!manifest.signature || typeof manifest.signature !== 'string') throw new Error('manifest is unsigned: refused');
  if (!publicKeyPem) throw new Error('no updater signing public key is configured: refused');
  const { signature, ...unsigned } = manifest;
  let ok = false;
  try {
    ok = cryptoVerify(null, Buffer.from(canonical(unsigned), 'utf8'), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64'));
  } catch { ok = false; }
  if (!ok) throw new Error('manifest signature does not verify (forged or wrong key): refused');
  return manifest;
}

export function verifyPackage(manifest, pkg) {
  if (!Buffer.isBuffer(pkg)) throw new Error('package is not bytes');
  if (pkg.length !== manifest.package_size) throw new Error(`package size ${pkg.length} does not match the signed manifest (${manifest.package_size}): refused`);
  if (sha256Hex(pkg) !== manifest.package_sha256) throw new Error('package SHA-256 does not match the signed manifest: refused');
  return pkg;
}

/** Anti-rollback: older (or same) is refused unless the customer admin explicitly overrides on the host. */
export function assertNotRollback(manifest, currentVersion, { allowDowngradeOverride = false } = {}) {
  const cmp = compareVersions(manifest.version, currentVersion);
  if (cmp > 0) return { upgrade: true };
  if (allowDowngradeOverride === true) return { upgrade: false, override: true };
  throw new Error(cmp === 0
    ? `version ${manifest.version} is already installed: nothing to do`
    : `version ${manifest.version} is older than the installed ${currentVersion}: anti-rollback refused (a customer-admin override on the host is required)`);
}

export function checkCompatibility(manifest, probe) {
  const problems = [];
  const needNode = manifest.min_node ?? '24.0.0';
  if (probe.node && compareVersions(String(probe.node).replace(/^v/, ''), needNode) < 0) problems.push(`Node ${probe.node} is below the required ${needNode}`);
  const needPg = manifest.min_postgres ?? '16';
  if (probe.postgres && compareVersions(String(probe.postgres), String(needPg)) < 0) problems.push(`Postgres ${probe.postgres} is below the required ${needPg}`);
  const needFree = Math.max(Number(manifest.min_free_bytes ?? 0), Number(manifest.package_size) * 3);
  if (typeof probe.freeBytes === 'number' && probe.freeBytes < needFree) problems.push(`free space ${probe.freeBytes} bytes is below the required ${needFree} (package x3 + backup headroom)`);
  if (problems.length) throw new Error(`compatibility check failed: ${problems.join('; ')}`);
  return { ok: true, needFree };
}

/** Maintenance window {days:[0-6], start:"HH:MM", end:"HH:MM"} in host local time; empty window = always allowed. */
export function inMaintenanceWindow(window, now = new Date()) {
  if (!window || (!window.start && !window.end)) return true;
  if (Array.isArray(window.days) && window.days.length && !window.days.includes(now.getDay())) return false;
  const mins = (s) => { const [h, m] = String(s).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const cur = now.getHours() * 60 + now.getMinutes();
  const start = mins(window.start ?? '00:00'); const end = mins(window.end ?? '23:59');
  return start <= end ? cur >= start && cur <= end : cur >= start || cur <= end; // overnight window wraps
}

export function decideMode(config, manifest, now = new Date()) {
  const mode = config.mode ?? 'off';
  if (!UPDATER_MODES.includes(mode)) throw new Error(`updater.mode must be one of ${UPDATER_MODES.join('|')}`);
  if (mode === 'off') return { action: 'none', reason: 'updater.mode is off' };
  if (mode === 'manual_approve') return config.approvedVersion === manifest.version
    ? { action: 'apply', reason: 'approved by the customer admin' }
    : { action: 'await_approval', reason: `version ${manifest.version} awaits customer-admin approval` };
  return inMaintenanceWindow(config.maintenanceWindow, now)
    ? { action: 'apply', reason: 'inside the maintenance window' }
    : { action: 'await_window', reason: 'outside the maintenance window' };
}

async function defaultExec(argv, opts = {}) {
  return new Promise((resolve, reject) => {
    if (!Array.isArray(argv) || !argv.length) return reject(new Error('empty command'));
    const child = spawn(argv[0], argv.slice(1), { shell: false, ...opts });
    let out = ''; let err = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve({ code, out, err }) : reject(new Error(`${argv[0]} exited ${code}: ${err.slice(0, 500)}`))));
  });
}

async function defaultHealth(url, fetchFn) {
  const r = await fetchFn(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`/health answered ${r.status}`);
  return true;
}

/**
 * Apply one verified package. deps are injectable for tests; production uses
 * the configured host commands. Returns the run record; on failure after the
 * backup it rolls back and rethrows with record.rolled_back = true.
 */
export async function applyUpdate({ config, manifest, pkg, deps = {} }) {
  const exec = deps.exec ?? defaultExec;
  const fetchFn = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? (() => new Date());
  const audit = deps.audit ?? (async (row) => {
    if (!config.auditLog) return;
    await mkdir(dirname(config.auditLog), { recursive: true });
    await appendFile(config.auditLog, `${JSON.stringify(row)}\n`, 'utf8');
  });
  const report = deps.report ?? (async (event, record) => {
    if (!config.reportUrl || !config.reportToken) return;
    try {
      await fetchFn(config.reportUrl, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-updater-token': config.reportToken },
        body: JSON.stringify({ event, version: record.version, from_version: record.from_version, state: record.state, detail: record.detail ?? null }),
        signal: AbortSignal.timeout(10000),
      });
    } catch { /* the audit log on the host stays the record; reporting never blocks an update */ }
  });
  const record = { version: manifest.version, from_version: config.currentVersion, state: 'started', started_at: now().toISOString(), steps: [] };
  const step = async (name, fn) => { await audit({ at: now().toISOString(), event: 'updater.step', step: name, version: manifest.version }); record.steps.push(name); return fn(); };
  const cmd = (name) => {
    const argv = config.commands?.[name];
    if (!Array.isArray(argv) || !argv.length) throw new Error(`updater command "${name}" is not configured on the host`);
    return exec(argv.map((a) => String(a).replaceAll('{version}', manifest.version).replaceAll('{from}', config.currentVersion)));
  };
  verifyManifest(manifest, config.publicKeyPem);
  verifyPackage(manifest, pkg);
  assertNotRollback(manifest, config.currentVersion, { allowDowngradeOverride: config.allowDowngradeOverride === true });
  const probe = deps.probe ?? (async () => {
    let freeBytes = null;
    try { const s = await statfs(config.installDir ?? '.'); freeBytes = Number(s.bavail) * Number(s.bsize); } catch { /* probe command below may still answer */ }
    return { node: process.versions.node, postgres: config.postgresVersion ?? null, freeBytes };
  });
  await step('compatibility', async () => checkCompatibility(manifest, await probe()));
  await report('updater.started', record);
  let backedUp = false;
  try {
    if (config.requireBackup !== false) { await step('backup', () => cmd('backup')); backedUp = true; }
    await step('expand', () => cmd('migrateExpand'));       // additive only; old code keeps running on the expanded schema
    await step('apply', async () => {
      if (config.packagePath) { await mkdir(dirname(config.packagePath), { recursive: true }); await writeFile(config.packagePath, pkg); }
      await cmd('apply');
    });
    await step('restart', () => cmd('restart'));
    await step('health', () => (config.healthUrl ? defaultHealth(config.healthUrl, fetchFn) : cmd('health')));
    await step('contract', () => cmd('migrateContract'));   // destructive cleanup only after the new version is healthy
    record.state = 'succeeded'; record.finished_at = now().toISOString();
    await audit({ at: record.finished_at, event: 'updater.succeeded', version: manifest.version, from_version: config.currentVersion });
    await report('updater.succeeded', record);
    return record;
  } catch (e) {
    record.state = 'failed'; record.detail = String(e?.message ?? e).slice(0, 1000);
    await audit({ at: now().toISOString(), event: 'updater.failed', version: manifest.version, detail: record.detail });
    await report('updater.failed', record);
    if (backedUp) {
      try {
        await step('restore', () => cmd('restore'));
        await step('restart_previous', () => cmd('restart'));
        await step('health_previous', () => (config.healthUrl ? defaultHealth(config.healthUrl, fetchFn) : cmd('health')));
        record.state = 'rolled_back'; record.rolled_back = true;
        await audit({ at: now().toISOString(), event: 'updater.rolled_back', version: manifest.version, from_version: config.currentVersion });
        await report('updater.rolled_back', record);
      } catch (re) {
        record.detail += `; rollback also failed: ${String(re?.message ?? re).slice(0, 500)}`;
        await audit({ at: now().toISOString(), event: 'updater.rollback_failed', version: manifest.version, detail: record.detail });
      }
    }
    record.finished_at = now().toISOString();
    const err = new Error(record.detail); err.record = record; throw err;
  }
}

/** Pull the manifest (and, when applying, the package) from the feed. HTTPS only, except a loopback test feed. */
export async function pullFromFeed(config, deps = {}) {
  const fetchFn = deps.fetch ?? globalThis.fetch;
  if (!config.feedUrl) throw new Error('updater.feed_url is not configured');
  const feed = new URL(config.feedUrl);
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(feed.hostname);
  if (feed.protocol !== 'https:' && !loopback) throw new Error('updater.feed_url must be https (the pull channel is never plaintext)');
  const mr = await fetchFn(config.feedUrl, { signal: AbortSignal.timeout(30000) });
  if (!mr.ok) throw new Error(`update feed answered ${mr.status}`);
  const manifest = verifyManifest(await mr.json(), config.publicKeyPem);
  return { manifest, fetchPackage: async () => {
    const url = new URL(manifest.package_url, config.feedUrl);
    if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) throw new Error('package_url must be https');
    const pr = await fetchFn(url, { signal: AbortSignal.timeout(600000) });
    if (!pr.ok) throw new Error(`package download answered ${pr.status}`);
    return verifyPackage(manifest, Buffer.from(await pr.arrayBuffer()));
  } };
}

/** One air-gapped file: {manifest, package_base64}. Same signature/SHA/anti-rollback checks as the pull path. */
export function parseAirGappedBundle(text, config) {
  if (config.allowAirgappedImport === false) throw new Error('air-gapped import is switched off (updater.allow_airgapped_import)');
  let bundle;
  try { bundle = JSON.parse(text); } catch { throw new Error('air-gapped bundle is not valid JSON'); }
  const manifest = verifyManifest(bundle.manifest, config.publicKeyPem);
  if (typeof bundle.package_base64 !== 'string') throw new Error('air-gapped bundle carries no package_base64');
  const pkg = verifyPackage(manifest, Buffer.from(bundle.package_base64, 'base64'));
  assertNotRollback(manifest, config.currentVersion, { allowDowngradeOverride: config.allowDowngradeOverride === true });
  return { manifest, pkg };
}

export async function loadConfig(path) {
  const raw = JSON.parse(await readFile(path, 'utf8'));
  return { mode: 'off', requireBackup: true, allowAirgappedImport: true, ...raw };
}

async function main(argv) {
  const [command, arg] = argv;
  const configPath = process.env.UPDATER_CONFIG ?? join(dirname(fileURLToPath(import.meta.url)), 'updater.config.json');
  const config = await loadConfig(configPath);
  if (command === 'status') { console.log(JSON.stringify({ currentVersion: config.currentVersion, mode: config.mode, feedConfigured: Boolean(config.feedUrl) })); return 0; }
  if (command === 'check' || command === 'apply') {
    const { manifest, fetchPackage } = await pullFromFeed(config);
    assertNotRollback(manifest, config.currentVersion, { allowDowngradeOverride: config.allowDowngradeOverride === true });
    const decision = decideMode(config, manifest);
    console.log(JSON.stringify({ event: 'updater.available', version: manifest.version, decision }));
    if (command === 'check' || decision.action !== 'apply') return 0;
    const record = await applyUpdate({ config, manifest, pkg: await fetchPackage() });
    console.log(JSON.stringify(record)); return 0;
  }
  if (command === 'import') {
    if (!arg) throw new Error('usage: updater.mjs import <bundle-file>');
    const { manifest, pkg } = parseAirGappedBundle(await readFile(arg, 'utf8'), config);
    const record = await applyUpdate({ config, manifest, pkg });
    console.log(JSON.stringify(record)); return 0;
  }
  throw new Error('usage: updater.mjs status|check|apply|import <bundle-file>');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((e) => {
    console.error(JSON.stringify({ event: 'updater.failed', detail: String(e?.message ?? e) }));
    process.exitCode = 1;
  });
}
