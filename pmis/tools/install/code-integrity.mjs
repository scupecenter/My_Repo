#!/usr/bin/env node
// Sham code-integrity manifest tool (all code files, SHA-256 + Ed25519 signature).
//
//   Vendor / packaging side (private key stays offline, never ships to a client):
//     node code-integrity.mjs keygen --private vendor-private.pem --public integrity-public-key.pub
//     node code-integrity.mjs generate --root <repo> --key vendor-private.pem --out pmis/integrity-manifest.json [--exclude <pattern>]...
//   Installed copy / update flow (public key only):
//     node code-integrity.mjs verify --root <repo> --manifest pmis/integrity-manifest.json --public-key pmis/tools/install/integrity-public-key.pub
//     node code-integrity.mjs verify-update --descriptor update.json --public-key pmis/tools/install/integrity-public-key.pub
//
// Exit codes: 0 clean / signed, 1 tamper or unsigned update found, 2 usage or unreadable input.
// The manifest format is workspace-integrity-manifest/1, shared with apps/api/src/security/code-integrity.ts;
// manifests signed with the legacy format string still verify, new manifests never carry it.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const FORMAT = 'workspace-integrity-manifest/1';
const LEGACY_FORMAT = 'sham-integrity-manifest/1';
const EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.sql', '.sh', '.json', '.yml', '.yaml', '.css', '.html', '.prisma', '.toml', '.md']);
const SKIP = new Set(['node_modules', '.git', 'dist', '.next', 'coverage', 'uploads', 'storage', '.turbo']);

function args(argv) {
  const out = { _: [], exclude: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--exclude') out.exclude.push(argv[++i]);
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}
function excluded(path, exclusions) {
  const p = path.split(sep).join('/');
  return exclusions.some((raw) => {
    const pat = String(raw).split(sep).join('/').replace(/^\.\//, '');
    if (!pat) return false;
    if (!pat.includes('*')) return p === pat || p.startsWith(pat.endsWith('/') ? pat : `${pat}/`);
    const rx = new RegExp(`^${pat.split('**').map((s) => s.split('*').map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*')}$`);
    return rx.test(p);
  });
}
function collect(root, exclusions) {
  const out = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      if (SKIP.has(name)) continue;
      const full = join(dir, name);
      const rel = relative(root, full).split(sep).join('/');
      if (excluded(rel, exclusions)) continue;
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (st.isFile()) {
        const dot = name.lastIndexOf('.');
        if (dot > 0 && EXT.has(name.slice(dot).toLowerCase())) out[rel] = createHash('sha256').update(readFileSync(full)).digest('hex');
      }
    }
  };
  walk(root);
  return out;
}
function canonical(m) {
  const files = {};
  for (const k of Object.keys(m.files).sort()) files[k] = m.files[k];
  return JSON.stringify({ format: m.format, generated_at: m.generated_at, algorithm: m.algorithm, files });
}
function fail(msg) {
  console.error(msg);
  process.exit(2);
}

const a = args(process.argv.slice(2));
const cmd = a._[0];

if (cmd === 'keygen') {
  if (!a.private || !a.public) fail('usage: keygen --private <pem> --public <pub>');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  mkdirSync(dirname(resolve(a.private)), { recursive: true });
  writeFileSync(a.private, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  writeFileSync(a.public, publicKey.export({ type: 'spki', format: 'pem' }));
  console.log(`vendor key pair written: private ${a.private} (keep offline, never ship), public ${a.public}`);
} else if (cmd === 'generate') {
  if (!a.root || !a.key || !a.out) fail('usage: generate --root <dir> --key <private.pem> --out <manifest.json> [--exclude <pattern>]...');
  const root = resolve(a.root);
  const base = { format: FORMAT, generated_at: new Date().toISOString(), algorithm: 'SHA-256', files: collect(root, a.exclude) };
  const value = sign(null, Buffer.from(canonical(base)), createPrivateKey(readFileSync(a.key, 'utf8'))).toString('base64');
  const manifest = { ...base, signature: { algorithm: 'Ed25519', value } };
  mkdirSync(dirname(resolve(a.out)), { recursive: true });
  writeFileSync(a.out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`signed integrity manifest: ${Object.keys(base.files).length} code files -> ${a.out}`);
} else if (cmd === 'verify') {
  if (!a.root || !a.manifest || !a['public-key']) fail('usage: verify --root <dir> --manifest <manifest.json> --public-key <pub> [--exclude <pattern>]...');
  if (!existsSync(a.manifest)) { console.error('manifest_missing: no signed integrity manifest'); process.exit(1); }
  let manifest;
  try { manifest = JSON.parse(readFileSync(a.manifest, 'utf8')); } catch { fail('manifest is not readable JSON'); }
  if ((manifest.format !== FORMAT && manifest.format !== LEGACY_FORMAT) || !manifest.signature?.value) { console.error('unsigned_manifest: manifest carries no vendor signature'); process.exit(1); }
  const pub = readFileSync(a['public-key'], 'utf8');
  let ok = false;
  try { ok = verify(null, Buffer.from(canonical(manifest)), createPublicKey(pub), Buffer.from(manifest.signature.value, 'base64')); } catch { ok = false; }
  if (!ok) { console.error('bad_signature: manifest signature does not verify'); process.exit(1); }
  const root = resolve(a.root);
  const actual = collect(root, a.exclude);
  const findings = [];
  for (const [path, expected] of Object.entries(manifest.files)) {
    if (excluded(path, a.exclude)) continue;
    if (!(path in actual)) findings.push(`missing: ${path}`);
    else if (actual[path] !== expected) findings.push(`modified: ${path}`);
  }
  for (const path of Object.keys(actual)) if (!(path in manifest.files)) findings.push(`added: ${path}`);
  if (findings.length > 0) {
    console.error(`code integrity FAILED (${findings.length} finding(s)):\n${findings.sort().join('\n')}`);
    process.exit(1);
  }
  console.log(`code integrity verified clean: ${Object.keys(manifest.files).length} code files match the signed manifest`);
} else if (cmd === 'verify-update') {
  if (!a.descriptor || !a['public-key']) fail('usage: verify-update --descriptor <update.json> --public-key <pub>');
  let d = null;
  try { d = JSON.parse(readFileSync(a.descriptor, 'utf8')); } catch { d = null; }
  let ok = false;
  if (d?.signature && d?.payload) {
    try { ok = verify(null, Buffer.from(d.payload), createPublicKey(readFileSync(a['public-key'], 'utf8')), Buffer.from(d.signature, 'base64')); } catch { ok = false; }
  }
  if (!ok) { console.error('unsigned_update: update descriptor carries no valid vendor signature; refusing'); process.exit(1); }
  console.log('update descriptor signature verified');
} else {
  fail('usage: code-integrity.mjs keygen|generate|verify|verify-update ...');
}
