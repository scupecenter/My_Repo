#!/usr/bin/env node
// Preflight for the installers: is there a vendor key the production API will accept?
// Same rule as assertTrustBundleForBoot() in apps/api/src/common/release-trust.ts (ARC-21, decision 806): at least one
// Ed25519 key that is active, inside its dates and not a REPLACE placeholder. It changes nothing and needs no packages.
//   node tools/install/check-trust-bundle.mjs [trust-bundle.json]     exit 0 = usable, 1 = not usable
import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'trust-bundle.json');
const now = Date.now();
const why = [];
let usable = 0;
try {
  const { keys } = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(keys)) throw new Error('it has no "keys" list');
  for (const k of keys) {
    const pem = String(k.public_key_pem ?? '');
    let bad = '';
    if (k.status !== 'active') bad = `status is ${k.status}`;
    else if (pem.includes('REPLACE')) bad = 'it is a REPLACE placeholder';
    else if (!(Date.parse(k.not_before) <= now)) bad = `it is not valid before ${k.not_before}`;
    else if (!(now < Date.parse(k.expires_at))) bad = `it expired on ${k.expires_at}`;
    else {
      try { if (createPublicKey(pem).asymmetricKeyType !== 'ed25519') bad = 'it is not an Ed25519 key'; } catch { bad = 'it is not a readable public key'; }
    }
    if (bad) why.push(`key ${k.key_id}: ${bad}`); else usable += 1;
  }
  if (keys.length === 0) why.push('it holds no key');
} catch (e) {
  why.push(e.message);
}
if (usable > 0) {
  console.log(`Vendor trust bundle: ${usable} active key(s).`);
} else {
  console.error(`The vendor trust bundle ${file} has no active vendor key: ${why.join('; ')}.`);
  console.error('The API does not start in production without one. The vendor creates the key once, offline: tools/vendor/release-key.sh generate <vault folder outside the repository>,');
  console.error('then ships the public trust-bundle.json from that folder as tools/install/trust-bundle.json. The private key never leaves the vault.');
  process.exit(1);
}
