#!/usr/bin/env node
// VENDOR SIDE ONLY — sign a customer license with the offline Ed25519 key (the same key pair as
// signed updates, see generate-update-key.sh). Run on the vendor's offline machine only: the
// private key is read here and nowhere else, never committed and never shipped to a client.
// Clients verify offline with the embedded public key (Settings > Data > Sales readiness >
// Protection > Import signed license; migration 9968).
//
// Usage:
//   node sign-license.mjs --private-key /secure/offline/sham-update-signing-key.pem \
//     --license-id LIC-2026-001 --issued-to "Customer name" \
//     [--edition standard|professional|enterprise] [--seats 50] \
//     [--modules pmo,connect] [--expires 2027-12-31] [--grace-days 30] \
//     [--out license.json]
//
// Omit --seats for unlimited seats, --modules to license every module, --expires for a
// perpetual license. Output: { payload, signature } JSON the customer admin pastes into the
// protection screen. The signature is Ed25519 over the canonical JSON of payload (keys sorted
// at every depth) — byte-identical to the API verifier in
// apps/api/src/sales-readiness/signed-license.ts.
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]?.replace(/^--/, "");
  if (!key || process.argv[i + 1] === undefined) {
    console.error(`Bad argument near ${process.argv[i]}`);
    process.exit(2);
  }
  args[key] = process.argv[i + 1];
}
if (!args["private-key"] || !args["license-id"] || !args["issued-to"]) {
  console.error("Required: --private-key, --license-id, --issued-to");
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

const payload = {
  license_id: args["license-id"],
  issued_to: args["issued-to"],
  edition: args.edition ?? null,
  seat_limit: args.seats === undefined ? null : Number(args.seats),
  modules: args.modules ? args.modules.split(",").map((m) => m.trim()).filter(Boolean) : [],
  issued_at: new Date().toISOString(),
  expires_at: args.expires ? new Date(args.expires).toISOString() : null,
  grace_days: args["grace-days"] === undefined ? 30 : Number(args["grace-days"]),
};
if (payload.seat_limit !== null && (!Number.isInteger(payload.seat_limit) || payload.seat_limit < 0)) {
  console.error("--seats must be a whole number of seats");
  process.exit(2);
}
if (!Number.isInteger(payload.grace_days) || payload.grace_days < 0 || payload.grace_days > 365) {
  console.error("--grace-days must be 0 to 365");
  process.exit(2);
}

const privateKey = createPrivateKey(readFileSync(args["private-key"], "utf8"));
const message = Buffer.from(canonicalJson(payload), "utf8");
const signature = sign(null, message, privateKey);
// Self-verify with the derived public key before reporting success.
if (!verify(null, message, createPublicKey(privateKey), signature)) {
  console.error("Self-verification failed; nothing written.");
  process.exit(1);
}
const document = JSON.stringify({ payload, signature: signature.toString("base64") }, null, 2) + "\n";
if (args.out) {
  writeFileSync(args.out, document);
  console.error(`Signed license ${payload.license_id} written to ${args.out}`);
} else {
  process.stdout.write(document);
}
