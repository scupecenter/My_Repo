import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { trustAnchors } from "./trust-anchors";

/**
 * Vendor-signed license (migration 9968, protection item 1). The license document is
 * { payload, signature } where signature is base64 Ed25519 over the canonical JSON of payload,
 * verified offline against the vendor public key entered and enabled in Settings
 * (license.vendor_key, activation 12424) — no server environment or server file supplies it,
 * so disabling or wiping the key in Settings stops verification. The private key stays offline
 * with the vendor and never reaches an installation. While no Settings key is enabled every
 * import is refused (fail
 * closed for new entitlements, never a kill-switch for existing use). Forged or unsigned
 * documents are refused here before anything reaches the database.
 */
export interface SignedLicensePayload {
  license_id: string;
  issued_to: string;
  edition: "standard" | "professional" | "enterprise" | null;
  seat_limit: number | null;
  modules: string[];
  issued_at: string | null;
  expires_at: string | null;
  grace_days: number;
  /** Architecture item 19: installation this license was issued for (SHA-256 hex), or null for
   * an unbound legacy license. A bound license refuses NEW use only on a different
   * installation; never a kill-key (reads, existing users, Settings, import door stay open). */
  installation_fingerprint: string | null;
}

export class SignedLicenseError extends Error {
  constructor(
    readonly code: "unsigned" | "forged" | "no_vendor_key" | "key_mismatch" | "invalid_payload",
    message: string,
  ) {
    super(message);
  }
}

/** Canonical JSON: object keys sorted at every depth, so signer and verifier hash the same bytes. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** True only for a readable Ed25519 public-key PEM: placeholders and private keys are refused. */
export function isEd25519PublicKeyPem(pem: string): boolean {
  const text = pem.trim();
  if (!text || text.includes("REPLACE_WITH") || text.includes("PRIVATE KEY")) return false;
  try {
    return createPublicKey(text).asymmetricKeyType === "ed25519";
  } catch {
    return false;
  }
}

export function publicKeyFingerprint(pem: string): string {
  const der = createPublicKey(pem).export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("hex");
}

function parsePayload(raw: unknown): SignedLicensePayload {
  const bad = (m: string) => new SignedLicenseError("invalid_payload", m);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("The license payload must be an object.");
  const p = raw as Record<string, unknown>;
  const licenseId = typeof p.license_id === "string" ? p.license_id.trim() : "";
  const issuedTo = typeof p.issued_to === "string" ? p.issued_to.trim() : "";
  if (!licenseId || licenseId.length > 120) throw bad("The license payload needs a license_id.");
  if (!issuedTo || issuedTo.length > 200) throw bad("The license payload needs issued_to.");
  const edition = p.edition ?? null;
  if (edition !== null && !["standard", "professional", "enterprise"].includes(edition as string))
    throw bad("The license edition is standard, professional, enterprise or null.");
  const seatLimit = p.seat_limit ?? null;
  if (seatLimit !== null && (!Number.isInteger(seatLimit) || (seatLimit as number) < 0))
    throw bad("The seat limit is a whole number of seats or null for unlimited.");
  const modules = p.modules ?? [];
  if (!Array.isArray(modules) || modules.some((m) => typeof m !== "string" || !m.trim() || m.length > 80))
    throw bad("The module list is a list of module names (empty licenses every module).");
  const rawFingerprint = p.installation_fingerprint ?? null;
  const installationFingerprint =
    rawFingerprint === null || rawFingerprint === ""
      ? null
      : typeof rawFingerprint === "string" && /^[0-9a-f]{64}$/.test(rawFingerprint.trim().toLowerCase())
        ? rawFingerprint.trim().toLowerCase()
        : (() => { throw bad("The license installation_fingerprint is a SHA-256 hex fingerprint or null."); })();
  const grace = p.grace_days ?? 30;
  if (!Number.isInteger(grace) || (grace as number) < 0 || (grace as number) > 365)
    throw bad("Grace days are a whole number from 0 to 365.");
  const dateOrNull = (v: unknown, name: string): string | null => {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v !== "string" || Number.isNaN(Date.parse(v))) throw bad(`The license ${name} must be a date or null.`);
    return new Date(v).toISOString();
  };
  return {
    license_id: licenseId,
    issued_to: issuedTo,
    edition: edition as SignedLicensePayload["edition"],
    seat_limit: seatLimit as number | null,
    modules: [...new Set((modules as string[]).map((m) => m.trim()))],
    issued_at: dateOrNull(p.issued_at, "issued_at"),
    expires_at: dateOrNull(p.expires_at, "expires_at"),
    grace_days: grace as number,
    installation_fingerprint: installationFingerprint,
  };
}

/**
 * Verify a signed license document offline. Returns the normalized payload plus the signature and
 * signing-key fingerprints (SHA-256) the database records. Throws SignedLicenseError for unsigned,
 * forged, mismatched-key or malformed documents; nothing is imported in those cases.
 */
export function verifySignedLicense(
  document: unknown,
  publicKeyPem: string | null,
  trustedKeyFingerprint = "",
): { payload: SignedLicensePayload; signatureFingerprint: string; signingKeyFingerprint: string } {
  if (!document || typeof document !== "object" || Array.isArray(document))
    throw new SignedLicenseError("unsigned", "The license document must be an object with payload and signature.");
  const doc = document as Record<string, unknown>;
  const signature = typeof doc.signature === "string" ? doc.signature.trim() : "";
  if (!signature || doc.payload === undefined)
    throw new SignedLicenseError("unsigned", "Unsigned licenses are refused: the document needs a payload and an Ed25519 signature.");
  if (!publicKeyPem)
    throw new SignedLicenseError(
      "no_vendor_key",
      "No vendor public key is entered and enabled in Settings yet, so a signed license cannot be verified. Enter and enable it in Settings > Data > Activation first. Existing use keeps working.",
    );
  let keyFingerprint: string;
  try {
    keyFingerprint = publicKeyFingerprint(publicKeyPem);
  } catch {
    throw new SignedLicenseError("no_vendor_key", "The installed vendor public key is not a readable Ed25519 public key.");
  }
  const trusted = trustedKeyFingerprint.trim().toLowerCase();
  if (trusted && trusted !== keyFingerprint)
    throw new SignedLicenseError(
      "key_mismatch",
      "The installed vendor public key does not match the trusted key fingerprint in the signed-update trust settings.",
    );
  const payload = parsePayload(doc.payload);
  let signatureBytes: Buffer;
  try {
    signatureBytes = Buffer.from(signature, "base64");
  } catch {
    throw new SignedLicenseError("forged", "The license signature is not readable base64.");
  }
  const message = Buffer.from(canonicalJson(doc.payload), "utf8");
  let ok: boolean;
  try {
    ok = verify(null, message, createPublicKey(publicKeyPem), signatureBytes);
  } catch {
    ok = false;
  }
  if (!ok)
    throw new SignedLicenseError(
      "forged",
      "The license signature does not verify against the vendor public key. The document was refused and recorded.",
    );
  return {
    payload,
    signatureFingerprint: createHash("sha256").update(signatureBytes).digest("hex"),
    signingKeyFingerprint: keyFingerprint,
  };
}

const MANIFEST_CANDIDATES = [
  "integrity-manifest.json",
  "pmis/integrity-manifest.json",
  "../integrity-manifest.json",
  "../../integrity-manifest.json",
  "tools/install/integrity-manifest.json",
];

/**
 * Integrity status from the integrity manifest file when one is present (read-only; the manifest
 * itself is produced by the integrity tooling). Returns null when no manifest exists, so the
 * caller falls back to the integrity status field in the protection settings.
 */
export function integrityManifestStatus(
): { status: string; detail: string; checked_at: string | null; source: string } | null {
  const configured = trustAnchors().integrityManifestStatusPath;
  const paths = [...(configured ? [configured] : []), ...MANIFEST_CANDIDATES.map((p) => join(process.cwd(), p))];
  for (const path of paths) {
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      const rawStatus = String(raw.status ?? raw.result ?? "").toLowerCase();
      const status = ["ok", "pass", "passed", "verified", "clean"].includes(rawStatus)
        ? "ok"
        : ["mismatch", "fail", "failed", "tampered", "modified"].includes(rawStatus)
          ? "mismatch"
          : "unknown";
      const checked = raw.checked_at ?? raw.generated_at ?? raw.created_at ?? null;
      return {
        status,
        detail: typeof raw.detail === "string" ? raw.detail.slice(0, 1000) : "",
        checked_at: typeof checked === "string" ? checked : null,
        source: "manifest",
      };
    } catch {
      return { status: "mismatch", detail: "The integrity manifest is present but unreadable.", checked_at: null, source: "manifest" };
    }
  }
  return null;
}

/** Item 19 decision, mirrored in SQL by license_gate_check (9981 section 4): a bound license
 * on a different (or unknown) installation refuses new use only; unbound legacy keeps working. */
export function licenseFingerprintDecision(input: {
  bound: string | null | undefined;
  actual: string | null | undefined;
  /** sales.protection enforce_installation_binding (default true): off = mismatch only warns. */
  enforceBinding?: boolean;
  /** sales.protection require_installation_binding (default false): on = an unbound
   * signed license refuses new use until a bound one is imported. */
  requireBinding?: boolean;
}): "allow" | "allow-unbound" | "refuse-new-use" | "refuse-unbound" {
  const bound = input.bound?.trim().toLowerCase() || null;
  if (!bound) {
    return input.requireBinding === true && input.enforceBinding !== false
      ? "refuse-unbound"
      : "allow-unbound";
  }
  const actual = input.actual?.trim().toLowerCase() || null;
  if (actual !== null && bound === actual) return "allow";
  return input.enforceBinding === false ? "allow" : "refuse-new-use";
}
