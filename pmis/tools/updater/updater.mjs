#!/usr/bin/env node
/**
 * On-prem pull updater host service (migration 999673, items 118-129 carrier 1).
 *
 * A standalone host process, outside the API (systemd unit or Docker in this
 * folder), that owns every host-level update action so the API process never
 * needs root, shell or filesystem rights over the installation:
 *
 *   pull     fetch manifest.json + manifest.json.sig + the artifact from the
 *            configured HTTPS feed (mode check_only/manual/auto, maintenance
 *            window enforced for auto), or
 *   import   one air-gapped bundle file (.shamupd: a tar holding exactly
 *            manifest.json, manifest.json.sig and the artifact),
 *   verify   Ed25519 signature over the exact manifest bytes against the
 *            embedded vendor key (pmis/tools/install/trusted-update-key.pub,
 *            the one trust root shared with verify-update-package.sh),
 *            SHA-256 of the artifact, anti-rollback (monotonic sequence and
 *            strictly greater version than the installed one), and
 *            compatibility (Node, PostgreSQL, free disk) before anything
 *            changes,
 *   backup   pg_dump (custom format, read back with pg_restore -l) plus a
 *            files snapshot of the current release, before any change,
 *   apply    stage the artifact into releases/<version>, run Expand then
 *            Migrate migrations (destructive statements refused there),
 *            atomically switch the `current` symlink, restart, require
 *            /health, only then run Contract migrations,
 *   rollback on any failure after the switch: symlink back, restore the
 *            pre-update database dump and files snapshot, restart, require
 *            /health again. Every step is one append-only audit JSONL line.
 *
 * Fail-closed: a placeholder trust root, a bad signature, a hash mismatch, a
 * rollback attempt, an incompatible host, a failed backup or an unhealthy
 * new release all refuse/stop; there is no unsigned path and no environment
 * override of the trust root. Node standard library only.
 */
import { createHash, createPublicKey, timingSafeEqual, verify as cryptoVerify } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync,
  readdirSync, renameSync, rmSync, statSync, statfsSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

export class UpdaterError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new UpdaterError(code, message); };

export const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

/** Dotted numeric version compare: -1, 0 or 1. Non-numeric parts refuse. */
export function compareVersions(a, b) {
  const pa = String(a).split('.'); const pb = String(b).split('.');
  for (const p of [...pa, ...pb]) if (!/^\d+$/.test(p)) fail('INVALID_VERSION', `not a dotted numeric version: ${a} / ${b}`);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = Number(pa[i] ?? 0) - Number(pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Minimal ustar reader (the bundle/artifact format); refuses traversal. */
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
    if (!Number.isFinite(size) || size < 0) fail('INVALID_BUNDLE', `bad tar entry size for ${path}`);
    const data = buf.subarray(off + 512, off + 512 + size);
    if (type === '0' || type === '\0') {
      const clean = path.replace(/^\.\//, '');
      if (!clean || clean.startsWith('/') || clean.split('/').includes('..')) {
        fail('INVALID_BUNDLE', `unsafe path in bundle: ${path}`);
      }
      files.set(clean, Buffer.from(data));
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/** ustar writer used by the vendor packer tests and air-gapped export. */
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

const DESTRUCTIVE = [
  /\bDROP\s+(TABLE|COLUMN|DATABASE|SCHEMA|INDEX|TYPE|FUNCTION)\b/i,
  /\bTRUNCATE\b/i,
  /\bDELETE\s+FROM\b(?![\s\S]*\bWHERE\b)/i,
  /\bALTER\s+TABLE\b[\s\S]*\bDROP\b/i,
];
/** Expand/Migrate phases must be backward compatible: nothing destructive. */
export function assertNonDestructive(sql, phase) {
  if (phase === 'contract') return;
  for (const re of DESTRUCTIVE) {
    if (re.test(sql)) fail('DESTRUCTIVE_MIGRATION', `${phase} migration contains a destructive statement (${re}); destructive work belongs in the contract phase after /health`);
  }
}

export function parseManifest(bytes) {
  let m;
  try { m = JSON.parse(bytes.toString('utf8')); } catch { fail('INVALID_MANIFEST', 'manifest is not JSON'); }
  if (!m || typeof m !== 'object' || Array.isArray(m)) fail('INVALID_MANIFEST', 'manifest is not an object');
  // Legacy signed-package fields (verify-update-package.sh) are accepted and
  // normalised, so one vendor package format serves both verifiers.
  const version = m.version ?? m.to_version;
  const artifactFile = m.artifact?.file ?? m.artifact_file ?? 'artifact.tar.gz';
  const artifactSha = m.artifact?.sha256 ?? m.artifact_sha256;
  if (typeof version !== 'string' || !/^\d+(\.\d+){1,3}$/.test(version)) fail('INVALID_MANIFEST', 'manifest version missing or not dotted numeric');
  if (typeof artifactSha !== 'string' || !/^[0-9a-f]{64}$/.test(artifactSha)) fail('INVALID_MANIFEST', 'manifest artifact sha256 missing or not hex');
  if (basename(artifactFile) !== artifactFile) fail('INVALID_MANIFEST', 'artifact file must be a plain file name');
  const sequence = m.sequence === undefined ? null : Number(m.sequence);
  if (sequence !== null && (!Number.isInteger(sequence) || sequence < 1)) fail('INVALID_MANIFEST', 'manifest sequence must be a positive integer');
  const migrations = Array.isArray(m.migrations) ? m.migrations : [];
  for (const mig of migrations) {
    if (!['expand', 'migrate', 'contract'].includes(mig?.phase) || typeof mig?.file !== 'string'
      || basename(mig.file) !== mig.file || !/^[0-9a-f]{64}$/.test(mig?.sha256 ?? '')) {
      fail('INVALID_MANIFEST', 'manifest migration entry is invalid (phase, file, sha256 required)');
    }
  }
  return {
    raw: m, version, sequence, artifactFile, artifactSha256: artifactSha,
    channel: typeof m.channel === 'string' ? m.channel : 'stable',
    commit: typeof m.commit === 'string' ? m.commit : null,
    fingerprint: typeof m.signing_key_fingerprint === 'string' ? m.signing_key_fingerprint : null,
    requires: {
      nodeMin: m.requires?.node_min ?? null,
      postgresMin: m.requires?.postgres_min ?? null,
      diskMb: Number(m.requires?.disk_mb ?? 0) || 0,
    },
    migrations,
    healthPath: typeof m.health_path === 'string' && m.health_path.startsWith('/') ? m.health_path : '/health',
  };
}

export class Updater {
  /**
   * config: { root, publicKeyPem, installed:{version,sequence}, mode,
   *   feedUrl, maintenanceWindow:{enabled,days,start,end}, requireBackup,
   *   airgappedAllowed, healthUrl, database:{name,port,host,user},
   *   restartCommand, runner, fetchImpl, now, nodeVersion, postgresVersion,
   *   freeDiskMb, dataDirs }
   * runner(cmd, args, opts) -> {code, stdout, stderr}; injectable for tests.
   */
  constructor(config) {
    this.cfg = {
      mode: 'off', requireBackup: true, airgappedAllowed: false,
      healthUrl: 'http://127.0.0.1:3000/api/v1/health',
      maintenanceWindow: { enabled: false, days: [], start: '02:00', end: '04:00' },
      dataDirs: [], ...config,
    };
    if (!this.cfg.root) fail('CONFIG', 'updater root is required');
    this.root = resolve(this.cfg.root);
    this.auditFile = join(this.root, 'updater-audit.jsonl');
    this.stateFile = join(this.root, 'updater-state.json');
  }

  audit(event, detail = {}) {
    mkdirSync(this.root, { recursive: true });
    appendFileSync(this.auditFile, `${JSON.stringify({ at: new Date(this.now()).toISOString(), event, ...detail })}\n`);
  }
  now() { return this.cfg.now ? this.cfg.now() : Date.now(); }
  state() {
    if (existsSync(this.stateFile)) {
      try { return JSON.parse(readFileSync(this.stateFile, 'utf8')); } catch { /* fall through */ }
    }
    return { installed: this.cfg.installed ?? { version: '0.0.0', sequence: 0 }, lastRun: null };
  }
  saveState(patch) {
    mkdirSync(this.root, { recursive: true });
    const next = { ...this.state(), ...patch };
    writeFileSync(this.stateFile, `${JSON.stringify(next, null, 2)}\n`);
    return next;
  }

  async run(cmd, args, opts = {}) {
    if (this.cfg.runner) return this.cfg.runner(cmd, args, opts);
    return new Promise((res) => {
      const child = spawn(cmd, args, { cwd: opts.cwd ?? this.root, env: { ...process.env, ...(opts.env ?? {}) } });
      let stdout = ''; let stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', (e) => res({ code: 127, stdout, stderr: String(e.message) }));
      child.on('close', (code) => res({ code: code ?? 1, stdout, stderr }));
      if (opts.input) { child.stdin.end(opts.input); } else child.stdin.end();
    });
  }

  trustedKey() {
    const pem = this.cfg.publicKeyPem
      ?? readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'install', 'trusted-update-key.pub'), 'utf8');
    if (/REPLACE|PLACEHOLDER/i.test(pem)) {
      fail('TRUST_ROOT_PLACEHOLDER', 'the embedded vendor update key is still the placeholder; updates are refused until release packaging embeds the real key');
    }
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== 'ed25519') fail('WRONG_KEY', 'trusted update key is not Ed25519');
    return key;
  }

  /** Verify manifest signature + artifact hash + anti-rollback + compatibility. */
  async verify(manifestBytes, signature, artifact) {
    const key = this.trustedKey();
    if (!Buffer.isBuffer(signature) || signature.length !== 64) fail('TAMPERED_SIGNATURE', 'Ed25519 signature must be exactly 64 bytes');
    if (!cryptoVerify(null, manifestBytes, key, signature)) fail('TAMPERED_SIGNATURE', 'Ed25519 signature does not verify over the manifest');
    const manifest = parseManifest(manifestBytes);
    if (manifest.fingerprint) {
      const der = key.export({ type: 'spki', format: 'der' });
      if (sha256Hex(der) !== manifest.fingerprint) fail('WRONG_KEY', 'manifest signing_key_fingerprint does not match the embedded key');
    }
    if (sha256Hex(artifact) !== manifest.artifactSha256) fail('CHECKSUM_MISMATCH', 'artifact SHA-256 does not match the signed manifest');
    const installed = this.state().installed;
    if (compareVersions(manifest.version, installed.version) <= 0) {
      fail('ANTI_ROLLBACK', `refusing version ${manifest.version}: installed is ${installed.version} (no downgrade, no reinstall)`);
    }
    if (manifest.sequence !== null && manifest.sequence <= Number(installed.sequence ?? 0)) {
      fail('ANTI_ROLLBACK', `refusing sequence ${manifest.sequence}: installed sequence is ${installed.sequence}`);
    }
    await this.checkCompatibility(manifest);
    this.audit('verified', { version: manifest.version, sequence: manifest.sequence, commit: manifest.commit });
    return manifest;
  }

  async checkCompatibility(manifest) {
    const nodeVersion = this.cfg.nodeVersion ?? process.versions.node;
    if (manifest.requires.nodeMin && compareVersions(nodeVersion, manifest.requires.nodeMin) < 0) {
      fail('INCOMPATIBLE', `Node ${nodeVersion} is below the required ${manifest.requires.nodeMin}`);
    }
    if (manifest.requires.postgresMin) {
      let pg = this.cfg.postgresVersion ?? null;
      if (!pg) {
        const r = await this.run('psql', ['--version']);
        pg = /(\d+(?:\.\d+)?)/.exec(r.stdout)?.[1] ?? null;
      }
      if (!pg || compareVersions(pg, manifest.requires.postgresMin) < 0) {
        fail('INCOMPATIBLE', `PostgreSQL ${pg ?? 'unknown'} is below the required ${manifest.requires.postgresMin}`);
      }
    }
    if (manifest.requires.diskMb > 0) {
      let freeMb = this.cfg.freeDiskMb;
      if (freeMb === undefined) {
        mkdirSync(this.root, { recursive: true });
        const s = statfsSync(this.root);
        freeMb = Math.floor((Number(s.bavail) * Number(s.bsize)) / (1024 * 1024));
      }
      if (freeMb < manifest.requires.diskMb) fail('INCOMPATIBLE', `free disk ${freeMb} MB is below the required ${manifest.requires.diskMb} MB`);
    }
  }

  inMaintenanceWindow(at = new Date(this.now())) {
    const w = this.cfg.maintenanceWindow;
    if (!w?.enabled) return true;
    if (Array.isArray(w.days) && w.days.length && !w.days.includes(at.getUTCDay())) return false;
    const mins = at.getUTCHours() * 60 + at.getUTCMinutes();
    const [sh, sm] = String(w.start ?? '02:00').split(':').map(Number);
    const [eh, em] = String(w.end ?? '04:00').split(':').map(Number);
    const start = sh * 60 + sm; const end = eh * 60 + em;
    return start <= end ? (mins >= start && mins < end) : (mins >= start || mins < end);
  }

  async fetchBytes(url) {
    const u = new URL(url);
    const local = ['127.0.0.1', 'localhost', '::1'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
      fail('INSECURE_FEED', `update feed must be HTTPS (got ${u.protocol}//${u.hostname})`);
    }
    const fetchImpl = this.cfg.fetchImpl ?? globalThis.fetch;
    const res = await fetchImpl(url, { redirect: 'error' });
    if (!res.ok) fail('FEED_ERROR', `feed answered ${res.status} for ${url}`);
    return Buffer.from(await res.arrayBuffer());
  }

  /** Pull manifest+signature+artifact from the feed and verify (no change). */
  async check() {
    if (this.cfg.mode === 'off') fail('MODE_OFF', 'updater.mode is off; no feed is contacted');
    if (!this.cfg.feedUrl) fail('CONFIG', 'updater.feed_url is not configured');
    const base = this.cfg.feedUrl.replace(/\/$/, '');
    const manifestBytes = await this.fetchBytes(`${base}/manifest.json`);
    const signature = await this.fetchBytes(`${base}/manifest.json.sig`);
    const manifest = parseManifest(manifestBytes);
    const artifact = await this.fetchBytes(`${base}/${manifest.artifactFile}`);
    const verified = await this.verify(manifestBytes, signature, artifact);
    return { manifest: verified, manifestBytes, signature, artifact };
  }

  /** One air-gapped file, verified exactly like a pulled package. */
  async importBundle(file) {
    if (!this.cfg.airgappedAllowed) fail('AIRGAPPED_OFF', 'updater.airgapped is off; air-gapped import is refused');
    const raw = readFileSync(file);
    const entries = readTar(raw);
    const manifestBytes = entries.get('manifest.json');
    const signature = entries.get('manifest.json.sig');
    if (!manifestBytes || !signature) fail('UNSIGNED', 'air-gapped bundle must contain manifest.json and manifest.json.sig');
    const manifest = parseManifest(manifestBytes);
    const artifact = entries.get(manifest.artifactFile);
    if (!artifact) fail('INVALID_BUNDLE', `air-gapped bundle is missing ${manifest.artifactFile}`);
    const verified = await this.verify(manifestBytes, signature, artifact);
    return { manifest: verified, manifestBytes, signature, artifact };
  }

  async backup() {
    const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-');
    const dir = join(this.root, 'backups', stamp);
    mkdirSync(dir, { recursive: true });
    const db = this.cfg.database ?? {};
    let dump = null;
    if (db.name) {
      dump = join(dir, `${db.name}.dump`);
      const args = ['-Fc', '-f', dump];
      if (db.host) args.push('-h', db.host);
      if (db.port) args.push('-p', String(db.port));
      if (db.user) args.push('-U', db.user);
      args.push(db.name);
      const r = await this.run('pg_dump', args);
      if (r.code !== 0) fail('BACKUP_FAILED', `pg_dump failed: ${r.stderr.slice(0, 300)}`);
      const check = await this.run('pg_restore', ['-l', dump]);
      if (check.code !== 0) fail('BACKUP_FAILED', 'the pre-update dump cannot be read back by pg_restore');
    }
    const current = join(this.root, 'current');
    if (existsSync(current)) cpSync(current, join(dir, 'files-current'), { recursive: true, dereference: true });
    for (const d of this.cfg.dataDirs ?? []) {
      if (existsSync(d)) cpSync(d, join(dir, 'data', basename(d)), { recursive: true });
    }
    writeFileSync(join(dir, 'backup.json'), JSON.stringify({ at: new Date(this.now()).toISOString(), dump, installed: this.state().installed }, null, 2));
    this.audit('backup', { dir, dump });
    return { dir, dump };
  }

  async restoreBackup(backup) {
    const db = this.cfg.database ?? {};
    if (backup.dump && db.name) {
      const args = ['--clean', '--if-exists', '-d', db.name];
      if (db.host) args.push('-h', db.host);
      if (db.port) args.push('-p', String(db.port));
      if (db.user) args.push('-U', db.user);
      args.push(backup.dump);
      const r = await this.run('pg_restore', args);
      if (r.code !== 0) fail('RESTORE_FAILED', `pg_restore failed: ${r.stderr.slice(0, 300)}`);
    }
    const files = join(backup.dir, 'files-current');
    if (existsSync(files)) {
      const current = join(this.root, 'current');
      rmSync(current, { recursive: true, force: true });
      cpSync(files, current, { recursive: true });
    }
    for (const d of this.cfg.dataDirs ?? []) {
      const saved = join(backup.dir, 'data', basename(d));
      if (existsSync(saved)) { rmSync(d, { recursive: true, force: true }); cpSync(saved, d, { recursive: true }); }
    }
    this.audit('restore', { dir: backup.dir });
  }

  async health() {
    const fetchImpl = this.cfg.fetchImpl ?? globalThis.fetch;
    const deadline = this.now() + (this.cfg.healthTimeoutMs ?? 90_000);
    let last = 'no answer';
    for (;;) {
      try {
        const res = await fetchImpl(this.cfg.healthUrl);
        const body = await res.json().catch(() => ({}));
        const checks = body.checks ?? {};
        if (res.ok && body.status !== 'down' && checks.database !== 'down' && checks.migrations !== 'down') return body;
        last = `status=${body.status ?? res.status}`;
      } catch (e) { last = String(e.message ?? e); }
      if (this.now() >= deadline) fail('HEALTH_FAILED', `/health did not become healthy: ${last}`);
      await new Promise((r) => setTimeout(r, this.cfg.healthPollMs ?? 1000));
    }
  }

  async restart() {
    if (!this.cfg.restartCommand) return;
    const [cmd, ...args] = this.cfg.restartCommand;
    const r = await this.run(cmd, args);
    if (r.code !== 0) fail('RESTART_FAILED', `restart failed: ${r.stderr.slice(0, 300)}`);
  }

  async runMigrations(manifest, stagedDir, phases) {
    for (const phase of phases) {
      for (const mig of manifest.migrations.filter((m) => m.phase === phase)) {
        const file = join(stagedDir, 'migrations', mig.file);
        if (!existsSync(file)) fail('INVALID_BUNDLE', `migration file missing from artifact: ${mig.file}`);
        const sql = readFileSync(file);
        if (sha256Hex(sql) !== mig.sha256) fail('CHECKSUM_MISMATCH', `migration ${mig.file} SHA-256 does not match the signed manifest`);
        assertNonDestructive(sql.toString('utf8'), phase);
        const db = this.cfg.database ?? {};
        if (db.name) {
          const args = ['-v', 'ON_ERROR_STOP=1', '-f', file];
          if (db.host) args.push('-h', db.host);
          if (db.port) args.push('-p', String(db.port));
          if (db.user) args.push('-U', db.user);
          args.push(db.name);
          const r = await this.run('psql', args);
          if (r.code !== 0) fail('MIGRATION_FAILED', `${phase} migration ${mig.file} failed: ${r.stderr.slice(0, 300)}`);
        }
        this.audit('migration', { phase, file: mig.file, version: manifest.version });
      }
    }
  }

  /**
   * Apply a verified package. Auto mode respects the maintenance window;
   * manual/import are explicit operator actions. Any failure after the
   * backup triggers automatic rollback + restore when requireBackup held.
   */
  async apply(pkg, { automatic = false } = {}) {
    const { manifest, artifact } = pkg;
    if (automatic && !this.inMaintenanceWindow()) {
      this.audit('deferred', { version: manifest.version, reason: 'outside maintenance window' });
      return { status: 'deferred', version: manifest.version };
    }
    const previous = this.state().installed;
    let backup = null;
    const stagedDir = join(this.root, 'releases', manifest.version);
    try {
      if (this.cfg.requireBackup) backup = await this.backup();
      else this.audit('backup_skipped', { version: manifest.version, reason: 'updater.require_backup is off (explicit setting)' });
      rmSync(stagedDir, { recursive: true, force: true });
      mkdirSync(stagedDir, { recursive: true });
      const tar = artifact.subarray(0, 2).equals(Buffer.from([0x1f, 0x8b])) ? gunzipSync(artifact) : artifact;
      for (const [name, data] of readTar(tar)) {
        const dest = join(stagedDir, name);
        if (!resolve(dest).startsWith(`${resolve(stagedDir)}${sep}`)) fail('INVALID_BUNDLE', `unsafe artifact path: ${name}`);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, data);
      }
      await this.runMigrations(manifest, stagedDir, ['expand', 'migrate']);
      const current = join(this.root, 'current');
      const next = join(this.root, '.current.next');
      rmSync(next, { force: true });
      symlinkSync(stagedDir, next);
      if (existsSync(current) && !lstatSync(current).isSymbolicLink()) {
        // First managed update: the pre-updater tree becomes the rollback release.
        const legacy = join(this.root, 'releases', `legacy-${previous.version}`);
        rmSync(legacy, { recursive: true, force: true });
        mkdirSync(dirname(legacy), { recursive: true });
        renameSync(current, legacy);
      }
      renameSync(next, current);
      await this.restart();
      await this.health();
      await this.runMigrations(manifest, stagedDir, ['contract']);
      const installed = { version: manifest.version, sequence: manifest.sequence ?? Number(previous.sequence ?? 0) + 1, commit: manifest.commit };
      this.saveState({ installed, lastRun: { status: 'applied', version: manifest.version, at: new Date(this.now()).toISOString(), backup: backup?.dir ?? null } });
      this.audit('applied', { from: previous.version, to: manifest.version, backup: backup?.dir ?? null });
      return { status: 'applied', version: manifest.version, backup: backup?.dir ?? null };
    } catch (e) {
      this.audit('failed', { version: manifest.version, code: e.code ?? 'ERROR', message: String(e.message).slice(0, 500) });
      if (backup) {
        try {
          await this.restoreBackup(backup);
          await this.restart();
          await this.health();
          this.saveState({ lastRun: { status: 'rolled_back', version: manifest.version, at: new Date(this.now()).toISOString(), backup: backup.dir } });
          this.audit('rolled_back', { version: manifest.version, restored: previous.version, backup: backup.dir });
          return { status: 'rolled_back', version: manifest.version, error: e.code ?? 'ERROR', backup: backup.dir };
        } catch (rollbackError) {
          this.audit('rollback_failed', { version: manifest.version, message: String(rollbackError.message).slice(0, 500) });
          throw rollbackError;
        }
      }
      throw e;
    }
  }

  async pullAndMaybeApply() {
    const pkg = await this.check();
    if (this.cfg.mode === 'check_only') {
      this.audit('check_only', { version: pkg.manifest.version });
      return { status: 'available', version: pkg.manifest.version };
    }
    if (this.cfg.mode === 'manual') return { status: 'available', version: pkg.manifest.version, pkg };
    if (this.cfg.mode === 'auto') return this.apply(pkg, { automatic: true });
    fail('MODE_OFF', 'updater.mode is off');
  }

  status() {
    const s = this.state();
    return {
      mode: this.cfg.mode, installed: s.installed, lastRun: s.lastRun,
      feedConfigured: Boolean(this.cfg.feedUrl), airgappedAllowed: Boolean(this.cfg.airgappedAllowed),
      requireBackup: Boolean(this.cfg.requireBackup), inMaintenanceWindow: this.inMaintenanceWindow(),
    };
  }
}

/** Claim one queued command from the API ledger, execute it, report the run. */
export async function pollOnce(updater, { apiUrl, token, fetchImpl } = {}) {
  const doFetch = fetchImpl ?? globalThis.fetch;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  const claimRes = await doFetch(`${apiUrl.replace(/\/$/, '')}/settings/updater/host/claims`, {
    method: 'POST', headers, body: '{}',
  });
  if (!claimRes.ok) fail('CLAIM_FAILED', `host claim answered ${claimRes.status}`);
  const claim = await claimRes.json();
  // Settings from the ledger drive this run (mode, feed, window, backup, air-gapped).
  if (claim.settings) {
    updater.cfg.mode = claim.settings.mode ?? updater.cfg.mode;
    updater.cfg.feedUrl = claim.settings.feed_url || updater.cfg.feedUrl;
    updater.cfg.requireBackup = claim.settings.require_backup !== false;
    updater.cfg.airgappedAllowed = claim.settings.airgapped === true;
    updater.cfg.maintenanceWindow = claim.settings.maintenance_window ?? updater.cfg.maintenanceWindow;
    updater.cfg.healthUrl = claim.settings.health_url || updater.cfg.healthUrl;
  }
  if (!claim.command) return { status: 'idle' };
  let result;
  try {
    if (claim.command.kind === 'check') {
      const r = await updater.pullAndMaybeApply();
      result = { status: r.status === 'available' ? 'available' : r.status, version: r.version };
    } else if (claim.command.kind === 'apply') {
      result = await updater.apply(await updater.check());
    } else if (claim.command.kind === 'import') {
      result = await updater.apply(await updater.importBundle(claim.command.payload?.file));
    } else {
      result = { status: 'failed', error: `unknown command ${claim.command.kind}` };
    }
  } catch (e) {
    result = { status: 'failed', error: `${e.code ?? 'ERROR'}: ${String(e.message).slice(0, 400)}` };
  }
  const reportRes = await doFetch(`${apiUrl.replace(/\/$/, '')}/settings/updater/host/reports`, {
    method: 'POST', headers,
    body: JSON.stringify({ command_id: claim.command.id, status: result.status, result }),
  });
  if (!reportRes.ok) fail('REPORT_FAILED', `host report answered ${reportRes.status}`);
  return result;
}

/** Host HTTP service: loopback by default, bearer token, no API dependency. */
export function serve(updater, { host = '127.0.0.1', port = 8791, token = '', apiUrl = '', pollMs = 15000 } = {}) {
  const server = createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
      if (req.url === '/health' && req.method === 'GET') return send(200, { status: 'ok', service: 'updater-host' });
      const given = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const ok = token && given.length === token.length
        && timingSafeEqual(Buffer.from(given), Buffer.from(token));
      if (!ok) return send(401, { code: 'unauthorized' });
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      if (req.url === '/status' && req.method === 'GET') return send(200, updater.status());
      if (req.url === '/check' && req.method === 'POST') {
        const r = await updater.pullAndMaybeApply();
        return send(200, { status: r.status, version: r.version });
      }
      if (req.url === '/apply' && req.method === 'POST') {
        const pkg = await updater.check();
        return send(200, await updater.apply(pkg));
      }
      if (req.url === '/import' && req.method === 'POST') {
        if (typeof body.file !== 'string') return send(422, { code: 'validation_failed', detail: 'file is required' });
        const pkg = await updater.importBundle(body.file);
        return send(200, body.apply === false ? { status: 'available', version: pkg.manifest.version } : await updater.apply(pkg));
      }
      return send(404, { code: 'not_found' });
    } catch (e) {
      return send(e instanceof UpdaterError ? 422 : 500, { code: e.code ?? 'internal_error', detail: String(e.message).slice(0, 500) });
    }
  });
  server.listen(port, host);
  if (apiUrl && token) {
    const tick = () => { pollOnce(updater, { apiUrl, token }).catch((e) => updater.audit('poll_failed', { message: String(e.message).slice(0, 300) })); };
    tick();
    server.pollTimer = setInterval(tick, pollMs);
  }
  return server;
}

function configFromEnv(env = process.env) {
  const file = env.UPDATER_CONFIG;
  const fromFile = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  return {
    root: env.UPDATER_ROOT ?? fromFile.root ?? '/opt/sham/updater',
    mode: env.UPDATER_MODE ?? fromFile.mode ?? 'off',
    feedUrl: env.UPDATER_FEED_URL ?? fromFile.feedUrl,
    airgappedAllowed: (env.UPDATER_AIRGAPPED ?? String(fromFile.airgappedAllowed ?? false)) === 'true',
    requireBackup: (env.UPDATER_REQUIRE_BACKUP ?? String(fromFile.requireBackup ?? true)) !== 'false',
    healthUrl: env.UPDATER_HEALTH_URL ?? fromFile.healthUrl,
    database: fromFile.database ?? (env.UPDATER_DB_NAME ? { name: env.UPDATER_DB_NAME, host: env.UPDATER_DB_HOST, port: env.UPDATER_DB_PORT, user: env.UPDATER_DB_USER } : undefined),
    restartCommand: fromFile.restartCommand,
    maintenanceWindow: fromFile.maintenanceWindow,
    dataDirs: fromFile.dataDirs ?? [],
    installed: fromFile.installed,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  const updater = new Updater(configFromEnv());
  const main = async () => {
    if (cmd === 'status') console.log(JSON.stringify(updater.status(), null, 2));
    else if (cmd === 'check') { const r = await updater.pullAndMaybeApply(); console.log(JSON.stringify({ status: r.status, version: r.version })); }
    else if (cmd === 'apply') console.log(JSON.stringify(await updater.apply(await updater.check())));
    else if (cmd === 'import') console.log(JSON.stringify(await updater.apply(await updater.importBundle(arg))));
    else if (cmd === 'serve') {
      const token = process.env.UPDATER_HOST_TOKEN ?? '';
      if (!token) fail('CONFIG', 'UPDATER_HOST_TOKEN is required to serve (from the host env file, never the API)');
      serve(updater, { host: process.env.UPDATER_HOST ?? '127.0.0.1', port: Number(process.env.UPDATER_PORT ?? 8791), token, apiUrl: process.env.UPDATER_API_URL ?? '' });
      console.log('updater host service listening');
    } else {
      console.error('usage: updater.mjs status|check|apply|import <bundle.shamupd>|serve');
      process.exitCode = 2;
    }
  };
  main().catch((e) => { console.error(`${e.code ?? 'ERROR'}: ${e.message}`); process.exitCode = 1; });
}
