#!/usr/bin/env node
// VENDOR SIDE ONLY — sign an App Marketplace package (marketplace-package/1) with the offline
// Ed25519 key (the same key pair as signed updates and licenses, see
// generate-update-key.sh and sign-license.mjs). Run on the vendor's offline machine
// only: the private key is read here and nowhere else, never committed and never
// shipped to a client. Clients verify offline with the one vendor public key entered
// and enabled in Settings (license.vendor_key; Settings > Screens > App Marketplace >
// Install from file; migration 12423) - there is no embedded or server-file key.
//
// Usage:
//   node sign-marketplace-package.mjs --private-key /secure/offline/vendor-update-signing-key.pem \
//     --package french-pack.json [--out french-pack.signed.json]
//
// --package is the unsigned package JSON: { format: "marketplace-package/1", key, kind
// ("custom_register" | "language_pack"), name_en, name_ar?, version, payload }.
// Any checksum/signature already present is discarded and recomputed: checksum is
// SHA-256 over the canonical JSON of every field except checksum and signature, and
// signature is base64 Ed25519 over the canonical JSON of every field except the
// signature itself (checksum included) — byte-identical to the API verifier in
// apps/api/src/settings/marketplace.service.ts. --out is created exclusively: an
// existing file is never overwritten, and --out naming the private key or the input
// package (directly, through a symbolic link, or as a hard link) is refused, so
// signing can never destroy the vendor key or the unsigned source. Without --out the
// signed package is written to stdout.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]?.replace(/^--/, "");
  if (!key || process.argv[i + 1] === undefined) {
    console.error(`Bad argument near ${process.argv[i]}`);
    process.exit(2);
  }
  args[key] = process.argv[i + 1];
}
if (!args["private-key"] || !args.package) {
  console.error("Required: --private-key, --package");
  process.exit(2);
}

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

let privateKeyPath;
let packagePath;
try {
  privateKeyPath = realpathSync(args["private-key"]);
} catch {
  console.error(`Private key not found: ${args["private-key"]}`);
  process.exit(1);
}
try {
  packagePath = realpathSync(args.package);
} catch {
  console.error(`Package file not found: ${args.package}`);
  process.exit(1);
}
// Refuse --out naming the private key or the input package before anything is
// written: same resolved path (covers symbolic links and ".." spellings), or the
// same file by device+inode (covers hard links under another name).
if (args.out) {
  let outPath;
  try {
    outPath = join(realpathSync(dirname(resolve(args.out))), basename(args.out));
  } catch {
    console.error(`--out directory does not exist: ${dirname(resolve(args.out))}`);
    process.exit(2);
  }
  const sameFile = (target) => {
    if (outPath === target) return true;
    try {
      const outStat = statSync(outPath);
      const targetStat = statSync(target);
      return outStat.dev === targetStat.dev && outStat.ino === targetStat.ino;
    } catch {
      return false; // --out does not exist yet: the exclusive create below still applies.
    }
  };
  if (sameFile(privateKeyPath)) {
    console.error("Refusing: --out is the private signing key; signing must never overwrite the key.");
    process.exit(1);
  }
  if (sameFile(packagePath)) {
    console.error("Refusing: --out is the input package; signing must never overwrite its source.");
    process.exit(1);
  }
}

let unsigned;
try {
  unsigned = JSON.parse(readFileSync(packagePath, "utf8"));
} catch {
  console.error(`Package file is not valid JSON: ${args.package}`);
  process.exit(1);
}
if (!unsigned || typeof unsigned !== "object" || Array.isArray(unsigned)
  || unsigned.format !== "marketplace-package/1"
  || typeof unsigned.key !== "string" || !unsigned.key
  || !["custom_register", "language_pack"].includes(unsigned.kind)
  || typeof unsigned.name_en !== "string" || !unsigned.name_en
  || typeof unsigned.version !== "string" || !/^\d+\.\d+\.\d+$/.test(unsigned.version)
  || !unsigned.payload || typeof unsigned.payload !== "object" || Array.isArray(unsigned.payload)) {
  console.error("Package must be marketplace-package/1 with key, kind, name_en, version and payload; refusing to sign.");
  process.exit(1);
}
delete unsigned.checksum;
delete unsigned.signature;

const privateKey = createPrivateKey(readFileSync(privateKeyPath, "utf8"));
if (privateKey.asymmetricKeyType !== "ed25519") {
  console.error(`Private key is not Ed25519 (${privateKey.asymmetricKeyType}); refusing to sign.`);
  process.exit(1);
}
const checksum = createHash("sha256").update(canonicalJson(unsigned), "utf8").digest("hex");
const withChecksum = { ...unsigned, checksum };
const message = Buffer.from(canonicalJson(withChecksum), "utf8");
const signature = sign(null, message, privateKey);
// Self-verify with the derived public key before reporting success.
if (!verify(null, message, createPublicKey(privateKey), signature)) {
  console.error("Self-verification failed; nothing written.");
  process.exit(1);
}
const document = JSON.stringify({ ...withChecksum, signature: signature.toString("base64") }, null, 2) + "\n";
if (args.out) {
  try {
    // Exclusive create ("wx"): fails if anything already exists at --out,
    // including a symbolic link, so no existing file — above all the
    // private key — can ever be truncated or overwritten by signing.
    writeFileSync(args.out, document, { flag: "wx", mode: 0o600 });
  } catch (err) {
    if (err && err.code === "EEXIST") {
      console.error(`Refusing: --out already exists and will not be overwritten: ${args.out}`);
    } else {
      console.error(`Cannot write --out ${args.out}: ${err && err.message ? err.message : err}`);
    }
    process.exit(1);
  }
  console.error(`Signed package ${unsigned.key} ${unsigned.version} written to ${args.out}`);
} else {
  process.stdout.write(document);
}
