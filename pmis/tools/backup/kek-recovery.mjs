#!/usr/bin/env node
// ARC-12 (Master decision 806): encrypted KEK recovery copy, Shamir 2-of-3.
// Separate offline export: the KEK is split into 3 shares, each encrypted
// under its custodian passphrase (scrypt + AES-256-GCM, format identical to
// apps/api/src/integrations/framework/secret-vault.ts). Any 2 shares
// reconstruct; 1 share reveals nothing. Shares are written 0600, one file
// per custodian, and are never stored in the database or printed.
//
//   node kek-recovery.mjs export  --key-file KEK.hex --key-id k1 \
//        --out-dir DIR --passphrase-files p1,p2,p3
//   node kek-recovery.mjs recover --shares s1.json,s2.json \
//        --passphrase-files p1,p2 --out KEK.hex
//   node kek-recovery.mjs fingerprint --key-file KEK.hex
// Passphrases come from files (0600), never argv, never the environment.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const die = (m) => { console.error(`kek-recovery: ${m}`); process.exit(1); };
const args = {};
for (let i = 3; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const cmd = process.argv[2];

const GF_EXP = new Uint8Array(512); const GF_LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; const x2 = x << 1; x = (x2 & 0x100 ? x2 ^ 0x11b : x2) ^ x; x &= 0xff; } for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]; }
const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);
const gfDiv = (a, b) => { if (b === 0) die('shamir division by zero'); return a === 0 ? 0 : GF_EXP[(GF_LOG[a] - GF_LOG[b] + 255) % 255]; };
const fingerprint = (kek) => createHash('sha256').update(kek).digest('hex');
const shareKey = (pass, salt) => {
  if (!pass || pass.length < 12) die('custodian passphrase must be at least 12 characters');
  return scryptSync(pass, salt, 32, { N: 16384, r: 8, p: 1 });
};
function readPassphrases(list, n) {
  const files = String(list ?? '').split(',').filter(Boolean);
  if (files.length !== n) die(`--passphrase-files needs exactly ${n} files`);
  return files.map((f) => readFileSync(f, 'utf8').replace(/\n$/, ''));
}
function readKek(file) {
  if (!file) die('--key-file is required');
  if ((statSync(file).mode & 0o077) !== 0) die(`key file ${file} must be mode 0600`);
  const raw = readFileSync(file, 'utf8').trim();
  const kek = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (kek.length !== 32) die('KEK must be 32 bytes (64 hex or base64)');
  return kek;
}

if (cmd === 'fingerprint') {
  console.log(fingerprint(readKek(args['key-file'])));
} else if (cmd === 'export') {
  const kek = readKek(args['key-file']);
  const keyId = args['key-id'] ?? 'k1';
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(keyId)) die('--key-id is invalid');
  if (!args['out-dir']) die('--out-dir is required');
  const passes = readPassphrases(args['passphrase-files'], 3);
  mkdirSync(args['out-dir'], { recursive: true, mode: 0o700 });
  const coeff = randomBytes(kek.length);
  for (const index of [1, 2, 3]) {
    const y = Buffer.alloc(kek.length);
    for (let i = 0; i < kek.length; i++) y[i] = kek[i] ^ gfMul(coeff[i], index);
    const salt = randomBytes(16); const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', shareKey(passes[index - 1], salt), iv);
    c.setAAD(Buffer.from(`kek-share:${keyId}:${index}`));
    const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from([index]), y])), c.final()]);
    const share = { version: 1, kind: 'kek-recovery-share', key_id: keyId, threshold: 2, shares: 3,
      index, fingerprint: fingerprint(kek), salt: salt.toString('base64url'),
      ciphertext: Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url') };
    const out = join(args['out-dir'], `kek-share-${index}-of-3.json`);
    writeFileSync(out, JSON.stringify(share, null, 2), { mode: 0o600, flag: 'wx' });
    console.log(`wrote ${out} (0600, custodian ${index} of 3, threshold 2)`);
  }
  console.log(`KEK fingerprint: ${fingerprint(kek)}`);
} else if (cmd === 'recover') {
  const shareFiles = String(args.shares ?? '').split(',').filter(Boolean);
  if (shareFiles.length < 2) die('recover needs 2 of 3 shares (--shares a,b)');
  const passes = readPassphrases(args['passphrase-files'], shareFiles.length);
  const opened = shareFiles.slice(0, 2).map((f, i) => {
    const s = JSON.parse(readFileSync(f, 'utf8'));
    if (s.kind !== 'kek-recovery-share' || s.threshold !== 2 || s.shares !== 3) die(`${f} is not a 2-of-3 KEK recovery share`);
    const raw = Buffer.from(s.ciphertext, 'base64url');
    const d = createDecipheriv('aes-256-gcm', shareKey(passes[i], Buffer.from(s.salt, 'base64url')), raw.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(Buffer.from(`kek-share:${s.key_id}:${s.index}`));
    d.setAuthTag(raw.subarray(12, 28));
    let plain;
    try { plain = Buffer.concat([d.update(raw.subarray(28)), d.final()]); }
    catch { die(`share ${f} does not decrypt with its custodian passphrase`); }
    if (plain[0] !== s.index) die('KEK share index mismatch');
    return { s, y: plain.subarray(1) };
  });
  const [a, b] = opened;
  if (a.s.index === b.s.index) die('recover needs 2 distinct shares');
  if (a.s.key_id !== b.s.key_id || a.s.fingerprint !== b.s.fingerprint) die('KEK shares belong to different keys');
  const kek = Buffer.alloc(a.y.length);
  for (let i = 0; i < kek.length; i++) {
    kek[i] = gfMul(a.y[i], gfDiv(b.s.index, a.s.index ^ b.s.index))
           ^ gfMul(b.y[i], gfDiv(a.s.index, a.s.index ^ b.s.index));
  }
  if (fingerprint(kek) !== a.s.fingerprint) die('recovered KEK fingerprint mismatch: refused');
  if (!args.out) die('--out is required');
  writeFileSync(args.out, kek.toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
  console.log(`recovered KEK written to ${args.out} (0600), fingerprint ${fingerprint(kek)} verified`);
} else {
  die('usage: kek-recovery.mjs export|recover|fingerprint (see header)');
}
