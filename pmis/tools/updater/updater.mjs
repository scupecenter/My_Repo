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
import { createHash, createPublicKey, timingSafeEqual, verify as cryptoVerify } from 'node:crypto';
import { createServer } from 'node:http';
import { appendFile, mkdir, readFile, statfs, writeFile } from 'node:fs/promises';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const UPDATER_EVENTS = ['updater.available', 'updater.started', 'updater.succeeded', 'updater.failed', 'updater.rolled_back'];
export const UPDATER_MODES = ['off', 'check_only', 'manual_approve', 'auto_in_window'];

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
  if (m.sequence !== undefined && (!Number.isSafeInteger(m.sequence) || m.sequence < 1)) throw new Error('manifest sequence must be a positive integer');
  if (m.channel !== undefined && (typeof m.channel !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(m.channel))) throw new Error('manifest channel is invalid');
  if (m.migrations !== undefined) {
    if (!Array.isArray(m.migrations)) throw new Error('manifest migrations must be an array');
    for (const mig of m.migrations) {
      if (!['expand', 'migrate', 'contract'].includes(mig?.phase) || typeof mig?.file !== 'string'
        || basename(mig.file) !== mig.file || !/^[0-9a-f]{64}$/.test(mig?.sha256 ?? '')) {
        throw new Error('manifest migration entry is invalid (phase, file, sha256 required)');
      }
    }
  }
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
export function assertNotRollback(manifest, currentVersion, { allowDowngradeOverride = false, currentSequence = 0, channel = null } = {}) {
  if (manifest.channel && channel && manifest.channel !== channel) {
    throw new Error(`manifest channel ${manifest.channel} does not match the configured channel ${channel}: refused`);
  }
  if (manifest.sequence !== undefined && Number(currentSequence) > 0 && manifest.sequence <= Number(currentSequence) && !allowDowngradeOverride) {
    throw new Error(`manifest sequence ${manifest.sequence} is not greater than the installed sequence ${currentSequence}: anti-rollback refused`);
  }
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
  // check_only (folded from #4409): pull + verify + report availability, never apply,
  // even when the version was approved; approval only takes effect in manual_approve.
  if (mode === 'check_only') return { action: 'check_only', reason: `version ${manifest.version} is available; check_only mode never applies` };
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
  if (config.staged === true || (config.installDir && !config.commands?.apply)) {
    return applyStagedPackage({ config, manifest, pkg, deps });
  }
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
  assertNotRollback(manifest, config.currentVersion, { allowDowngradeOverride: config.allowDowngradeOverride === true, currentSequence: config.currentSequence ?? 0, channel: config.channel ?? null });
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
    if (backedUp && config.autoRollback !== false) {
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
  if (config.allowAirgappedImport !== true) throw new Error('air-gapped import is switched off (updater.allow_airgapped_import)');
  if (Buffer.isBuffer(text) && text[0] !== 0x7b) return parseTarBundle(text, config);
  let bundle;
  try { bundle = JSON.parse(Buffer.isBuffer(text) ? text.toString('utf8') : text); } catch { throw new Error('air-gapped bundle is not valid JSON'); }
  const manifest = verifyManifest(bundle.manifest, config.publicKeyPem);
  if (typeof bundle.package_base64 !== 'string') throw new Error('air-gapped bundle carries no package_base64');
  const pkg = verifyPackage(manifest, Buffer.from(bundle.package_base64, 'base64'));
  assertNotRollback(manifest, config.currentVersion, { allowDowngradeOverride: config.allowDowngradeOverride === true, currentSequence: config.currentSequence ?? 0, channel: config.channel ?? null });
  return { manifest, pkg };
}

/** Destructive SQL is refused outside the contract phase (expand/migrate stay backward compatible). */
const DESTRUCTIVE_SQL = [
  /\bDROP\s+(TABLE|COLUMN|DATABASE|SCHEMA|INDEX|TYPE|FUNCTION)\b/i,
  /\bTRUNCATE\b/i,
  /\bDELETE\s+FROM\b(?![\s\S]*\bWHERE\b)/i,
  /\bALTER\s+TABLE\b[\s\S]*\bDROP\b/i,
];
export function assertNonDestructive(sql, phase) {
  if (phase === 'contract') return;
  for (const re of DESTRUCTIVE_SQL) {
    if (re.test(String(sql))) throw new Error(`${phase} migration contains a destructive statement; destructive work belongs in the contract phase after /health`);
  }
}

/** Minimal ustar reader for staged packages and .shamupd bundles; refuses path traversal. */
export function readTar(buf) {
  const files = new Map();
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((x) => x === 0)) break;
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const path = prefix ? `${prefix}/${name}` : name;
    const size = parseInt(header.subarray(124, 136).toString('ascii').trim() || '0', 8);
    const type = String.fromCharCode(header[156] || 48);
    if (!Number.isFinite(size) || size < 0) throw new Error(`bad tar entry size for ${path}`);
    const data = buf.subarray(off + 512, off + 512 + size);
    if (type === '0' || type === '\0') {
      const clean = path.replace(/^\.\//, '');
      if (!clean || clean.startsWith('/') || clean.split('/').includes('..')) throw new Error(`unsafe path in bundle: ${path}`);
      files.set(clean, Buffer.from(data));
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/** ustar writer for vendor packaging tests and air-gapped export. */
export function writeTar(entries) {
  const chunks = [];
  for (const [name, data] of entries) {
    const body = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    const header = Buffer.alloc(512, 0);
    header.write(name.slice(0, 100), 0, 'utf8');
    header.write('0000644\0', 100, 'ascii');
    header.write('0000000\0', 108, 'ascii');
    header.write('0000000\0', 116, 'ascii');
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
    header.write('00000000000\0', 136, 'ascii');
    header.write('        ', 148, 'ascii');
    header.write('0', 156, 'ascii');
    header.write('ustar\0', 257, 'ascii');
    let sum = 0; for (const x of header) sum += x;
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    chunks.push(header, body);
    const pad = (512 - (body.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad, 0));
  }
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

/** One .shamupd tar file: manifest.json (signed) + the artifact it names. Same checks as pull. */
export function parseTarBundle(buf, config) {
  const entries = readTar(buf);
  const manifestBytes = entries.get('manifest.json');
  if (!manifestBytes) throw new Error('air-gapped bundle must contain manifest.json');
  const manifest = verifyManifest(JSON.parse(manifestBytes.toString('utf8')), config.publicKeyPem);
  const artifactName = basename(String(manifest.package_file ?? 'artifact.tar.gz'));
  const pkg = entries.get(artifactName);
  if (!pkg) throw new Error(`air-gapped bundle is missing ${artifactName}`);
  verifyPackage(manifest, pkg);
  assertNotRollback(manifest, config.currentVersion, {
    allowDowngradeOverride: config.allowDowngradeOverride === true,
    currentSequence: config.currentSequence ?? 0, channel: config.channel ?? null,
  });
  return { manifest, pkg };
}

async function healthLoop(config, fetchFn, deps) {
  if (deps.health) return deps.health();
  if (!config.healthUrl) return true;
  const deadline = Date.now() + (config.healthTimeoutMs ?? 90_000);
  let last = 'no answer';
  for (;;) {
    try {
      const r = await fetchFn(config.healthUrl, { signal: AbortSignal.timeout(15000) });
      const body = await r.json().catch((e) => { console.warn(`[p1] health body not JSON: ${e?.name ?? 'unknown'}`); return {}; });
      const checks = body.checks ?? {};
      if (r.ok && body.status !== 'down' && checks.database !== 'down' && checks.migrations !== 'down') return body;
      last = `status=${body.status ?? r.status}`;
    } catch (e) { last = String(e?.message ?? e); }
    if (Date.now() >= deadline) throw new Error(`/health did not become healthy: ${last}`);
    await new Promise((res) => setTimeout(res, config.healthPollMs ?? 1000));
  }
}

/**
 * Real staged apply on the customer host (no placeholder commands): verified
 * backup (pg_dump read back with pg_restore -l, plus a files snapshot),
 * stage the signed tar artifact into releases/<version>, expand/migrate
 * migrations with the destructive guard, atomic `current` switch, restart,
 * /health loop, then contract. Any failure after the backup restores the
 * database dump and files snapshot and switches back (automatic rollback,
 * unless updater.auto_rollback is explicitly off).
 */
export async function applyStagedPackage({ config, manifest, pkg, deps = {} }) {
  const exec = deps.exec ?? defaultExec;
  const fetchFn = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? (() => new Date());
  if (!config.installDir) throw new Error('updater installDir is not configured on the host');
  const root = resolve(config.installDir);
  verifyManifest(manifest, config.publicKeyPem);
  verifyPackage(manifest, pkg);
  assertNotRollback(manifest, config.currentVersion, {
    allowDowngradeOverride: config.allowDowngradeOverride === true,
    currentSequence: config.currentSequence ?? 0, channel: config.channel ?? null,
  });
  const audit = deps.audit ?? (async (row) => {
    const file = config.auditLog ?? join(root, 'updater-audit.jsonl');
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(row)}\n`, 'utf8');
  });
  const record = { version: manifest.version, from_version: config.currentVersion, state: 'started', started_at: now().toISOString(), steps: [] };
  const step = async (name, fn) => { await audit({ at: now().toISOString(), event: 'updater.step', step: name, version: manifest.version }); record.steps.push(name); return fn(); };
  const db = config.database ?? {};
  const dbArgs = () => [...(db.host ? ['-h', db.host] : []), ...(db.port ? ['-p', String(db.port)] : []), ...(db.user ? ['-U', db.user] : [])];
  const restart = async () => {
    if (deps.restart) return deps.restart();
    const argv = config.commands?.restart;
    if (Array.isArray(argv) && argv.length) return exec(argv.map(String));
    return null;
  };
  const runMigrations = async (stagedDir, phases) => {
    for (const phase of phases) {
      for (const mig of (manifest.migrations ?? []).filter((m) => m.phase === phase)) {
        const file = join(stagedDir, 'migrations', mig.file);
        if (!existsSync(file)) throw new Error(`migration file missing from artifact: ${mig.file}`);
        const sql = readFileSync(file);
        if (sha256Hex(sql) !== mig.sha256) throw new Error(`migration ${mig.file} SHA-256 does not match the signed manifest`);
        assertNonDestructive(sql.toString('utf8'), phase);
        if (deps.migrationRunner) await deps.migrationRunner(phase, file, sql.toString('utf8'));
        else if (db.name) await exec(['psql', '-v', 'ON_ERROR_STOP=1', '-f', file, ...dbArgs(), db.name]);
        await audit({ at: now().toISOString(), event: 'updater.migration', phase, file: mig.file, version: manifest.version });
      }
    }
  };
  let backup = null;
  const stagedDir = join(root, 'releases', manifest.version);
  const current = join(root, 'current');
  try {
    const probe = deps.probe ?? (async () => {
      let freeBytes = null;
      try { const s = await statfs(root); freeBytes = Number(s.bavail) * Number(s.bsize); } catch { /* compatibility reports it */ }
      return { node: process.versions.node, postgres: config.postgresVersion ?? null, freeBytes };
    });
    await step('compatibility', async () => checkCompatibility(manifest, await probe()));
    if (config.requireBackup !== false) {
      backup = await step('backup', async () => {
        const stamp = now().toISOString().replace(/[:.]/g, '-');
        const dir = join(root, 'backups', stamp);
        mkdirSync(dir, { recursive: true });
        let dump = null;
        if (db.name) {
          dump = join(dir, `${db.name}.dump`);
          await exec(['pg_dump', '-Fc', '-f', dump, ...dbArgs(), db.name]);
          await exec(['pg_restore', '-l', dump]); // read the dump back before anything changes
        }
        if (existsSync(current)) cpSync(current, join(dir, 'files-current'), { recursive: true, dereference: true });
        writeFileSync(join(dir, 'backup.json'), JSON.stringify({ at: now().toISOString(), dump, from_version: config.currentVersion }, null, 2));
        return { dir, dump };
      });
    }
    await step('stage', async () => {
      rmSync(stagedDir, { recursive: true, force: true });
      mkdirSync(stagedDir, { recursive: true });
      const tar = pkg.subarray(0, 2).equals(Buffer.from([0x1f, 0x8b])) ? gunzipSync(pkg) : pkg;
      for (const [name, data] of readTar(tar)) {
        const dest = join(stagedDir, name);
        if (!resolve(dest).startsWith(`${resolve(stagedDir)}${sep}`)) throw new Error(`unsafe artifact path: ${name}`);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, data);
      }
    });
    await step('expand', () => runMigrations(stagedDir, ['expand', 'migrate']));
    await step('switch', async () => {
      const next = join(root, '.current.next');
      rmSync(next, { force: true });
      symlinkSync(stagedDir, next);
      if (existsSync(current) && !lstatSync(current).isSymbolicLink()) {
        const legacy = join(root, 'releases', `legacy-${config.currentVersion}`);
        rmSync(legacy, { recursive: true, force: true });
        mkdirSync(dirname(legacy), { recursive: true });
        renameSync(current, legacy);
      }
      renameSync(next, current);
    });
    await step('restart', restart);
    await step('health', () => healthLoop(config, fetchFn, deps));
    await step('contract', () => runMigrations(stagedDir, ['contract']));
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'updater-state.json'), `${JSON.stringify({ version: manifest.version, sequence: manifest.sequence ?? Number(config.currentSequence ?? 0) + 1, at: now().toISOString() }, null, 2)}\n`);
    record.state = 'succeeded'; record.finished_at = now().toISOString();
    await audit({ at: record.finished_at, event: 'updater.succeeded', version: manifest.version, from_version: config.currentVersion, backup: backup?.dir ?? null });
    return record;
  } catch (e) {
    record.state = 'failed'; record.detail = String(e?.message ?? e).slice(0, 1000);
    await audit({ at: now().toISOString(), event: 'updater.failed', version: manifest.version, detail: record.detail });
    if (backup && config.autoRollback !== false) {
      try {
        await step('restore', async () => {
          if (backup.dump && db.name) await exec(['pg_restore', '--clean', '--if-exists', '-d', db.name, ...dbArgs(), backup.dump]);
          const files = join(backup.dir, 'files-current');
          if (existsSync(files)) { rmSync(current, { recursive: true, force: true }); cpSync(files, current, { recursive: true }); }
        });
        await step('restart_previous', restart);
        await step('health_previous', () => healthLoop(config, fetchFn, deps));
        record.state = 'rolled_back'; record.rolled_back = true;
        await audit({ at: now().toISOString(), event: 'updater.rolled_back', version: manifest.version, from_version: config.currentVersion, backup: backup.dir });
      } catch (re) {
        record.detail += `; rollback also failed: ${String(re?.message ?? re).slice(0, 500)}`;
        await audit({ at: now().toISOString(), event: 'updater.rollback_failed', version: manifest.version, detail: record.detail });
      }
    }
    record.finished_at = now().toISOString();
    const err = new Error(record.detail); err.record = record; throw err;
  }
}

/**
 * Host claim + poll (folded from #4409): the screen is the source of truth.
 * The host config file carries only apiUrl, reportToken and host-local
 * commands/install paths; mode, feed, window, signing key, channel and the
 * approved version are claimed from the API with the host token on every
 * poll, so an admin approval in the screen reaches the host with no manual
 * config edit. A refused claim (wrong/rotated token) stops the poll.
 */
export async function claimSettings(config, deps = {}) {
  const fetchFn = deps.fetch ?? globalThis.fetch;
  if (!config.apiUrl) throw new Error('updater apiUrl is not configured on the host (activation: set apiUrl + reportToken in updater.config.json)');
  if (!config.reportToken) throw new Error('updater reportToken is not configured on the host (activation: rotate the host token in the updater screen and put it in updater.config.json)');
  const r = await fetchFn(`${String(config.apiUrl).replace(/\/$/, '')}/updater/claim`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-updater-token': config.reportToken },
    body: '{}', signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`host claim refused: API answered ${r.status} (token mismatch or rotated; re-rotate in the screen)`);
  const body = await r.json();
  const s = body.settings ?? {};
  return {
    ...config,
    mode: s.mode ?? config.mode,
    feedUrl: s.feed_url || config.feedUrl,
    maintenanceWindow: s.maintenance_window ?? config.maintenanceWindow,
    requireBackup: s.require_backup !== false,
    allowAirgappedImport: s.allow_airgapped_import === true,
    publicKeyPem: s.signing_public_key || config.publicKeyPem,
    channel: s.channel ?? config.channel,
    autoRollback: s.auto_rollback !== false,
    healthUrl: s.health_url || config.healthUrl,
    approvedVersion: s.approved_version || config.approvedVersion,
    currentVersion: s.current_version || config.currentVersion,
    reportUrl: config.reportUrl ?? `${String(config.apiUrl).replace(/\/$/, '')}/updater/report`,
  };
}

export async function pollOnce(config, deps = {}) {
  const claimed = await claimSettings(config, deps);
  if ((claimed.mode ?? 'off') === 'off') return { status: 'off', decision: { action: 'none', reason: 'updater.mode is off in the screen settings' } };
  const { manifest, fetchPackage } = await pullFromFeed(claimed, deps);
  assertNotRollback(manifest, claimed.currentVersion, { allowDowngradeOverride: claimed.allowDowngradeOverride === true, currentSequence: claimed.currentSequence ?? 0, channel: claimed.channel ?? null });
  const decision = decideMode(claimed, manifest, deps.now ? deps.now() : new Date());
  if (decision.action !== 'apply') return { status: 'available', version: manifest.version, decision };
  const record = await applyUpdate({ config: claimed, manifest, pkg: await fetchPackage(), deps });
  return { status: record.state, version: manifest.version, decision, record };
}

/** Host-local environment overrides (ported from the duplicate carriers
 * #4409/#4418 configFromEnv): Docker/systemd env files can carry the
 * activation values without editing updater.config.json. Empty values
 * never clobber the file; screen settings claimed via poll still win
 * for mode/feed/window/key/approval. */
export function configFromEnv(env = process.env, base = {}) {
  const out = { ...base };
  const map = { UPDATER_API_URL: 'apiUrl', UPDATER_REPORT_TOKEN: 'reportToken',
    UPDATER_FEED_URL: 'feedUrl', UPDATER_MODE: 'mode', UPDATER_CURRENT_VERSION: 'currentVersion' };
  for (const [envKey, key] of Object.entries(map)) {
    if (typeof env[envKey] === 'string' && env[envKey] !== '') out[key] = env[envKey];
  }
  return out;
}

export async function loadConfig(path, env = process.env) {
  const raw = JSON.parse(await readFile(path, 'utf8'));
  return configFromEnv(env, { mode: 'off', requireBackup: true, allowAirgappedImport: false, autoRollback: true, channel: 'stable', ...raw });
}

/** Optional loopback host link (ported from the duplicate carriers
 * #4409/#4418 serve(), narrowed): binds 127.0.0.1/::1 only, requires the
 * host token (timing-safe), and its only action is POST /check =
 * pollOnce, so screen mode/approval still decide whether anything
 * applies — there is deliberately no /apply or /import bypass. The
 * default remains pull-only via the systemd timer / Docker poll. */
export function serveHost(config, { host = '127.0.0.1', port = 8791, token = config.reportToken, deps = {} } = {}) {
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error(`updater host link is loopback-only; refusing to bind ${host}`);
  if (!token) throw new Error('updater host link requires the host token (activation: rotate it in the updater screen, set reportToken/UPDATER_REPORT_TOKEN on the host)');
  const server = createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
      if (req.url === '/health' && req.method === 'GET') return send(200, { status: 'ok', service: 'updater-host' });
      const given = String(req.headers['x-updater-token'] ?? req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const ok = given.length === token.length && timingSafeEqual(Buffer.from(given), Buffer.from(token));
      if (!ok) return send(401, { code: 'unauthorized' });
      if (req.url === '/status' && req.method === 'GET') {
        return send(200, { currentVersion: config.currentVersion ?? null, mode: config.mode ?? 'off', feedConfigured: Boolean(config.feedUrl) });
      }
      if (req.url === '/check' && req.method === 'POST') {
        const out = await pollOnce(config, deps);
        return send(200, { status: out.status, version: out.version ?? null, decision: out.decision ?? null });
      }
      return send(404, { code: 'not_found' });
    } catch (e) {
      return send(500, { code: 'internal_error', detail: String(e?.message ?? e).slice(0, 500) });
    }
  });
  server.listen(port, host);
  return server;
}

async function main(argv) {
  const [command, arg] = argv;
  const configPath = process.env.UPDATER_CONFIG ?? join(dirname(fileURLToPath(import.meta.url)), 'updater.config.json');
  const config = await loadConfig(configPath);
  if (command === 'status') { console.log(JSON.stringify({ currentVersion: config.currentVersion, mode: config.mode, feedConfigured: Boolean(config.feedUrl) })); return 0; }
  if (command === 'check' || command === 'apply') {
    const { manifest, fetchPackage } = await pullFromFeed(config);
    assertNotRollback(manifest, config.currentVersion, { allowDowngradeOverride: config.allowDowngradeOverride === true, currentSequence: config.currentSequence ?? 0, channel: config.channel ?? null });
    const decision = decideMode(config, manifest);
    console.log(JSON.stringify({ event: 'updater.available', version: manifest.version, decision }));
    if (command === 'check' || decision.action !== 'apply') return 0;
    const record = await applyUpdate({ config, manifest, pkg: await fetchPackage() });
    console.log(JSON.stringify(record)); return 0;
  }
  if (command === 'poll') {
    const out = await pollOnce(config);
    console.log(JSON.stringify(out)); return 0;
  }
  if (command === 'serve') {
    const host = process.env.UPDATER_HOST_BIND ?? '127.0.0.1';
    const port = Number(process.env.UPDATER_HOST_PORT ?? 8791);
    serveHost(config, { host, port });
    console.log(JSON.stringify({ event: 'updater.host_link', host, port }));
    return 0; // the listening server keeps the process alive
  }
  if (command === 'import') {
    if (!arg) throw new Error('usage: updater.mjs import <bundle-file>');
    const { manifest, pkg } = parseAirGappedBundle(await readFile(arg), config);
    const record = await applyUpdate({ config, manifest, pkg });
    console.log(JSON.stringify(record)); return 0;
  }
  throw new Error('usage: updater.mjs status|poll|serve|check|apply|import <bundle-file>');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((e) => {
    console.error(JSON.stringify({ event: 'updater.failed', detail: String(e?.message ?? e) }));
    process.exitCode = 1;
  });
}
