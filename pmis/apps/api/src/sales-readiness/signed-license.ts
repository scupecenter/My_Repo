/**
 * Vendor-signed license (migration 9968, protection item 1). The license document is
 * { payload, signature } where signature is base64 Ed25519 over the canonical JSON of payload,
 * verified offline against the vendor public key entered on the Trust settings
 * screen (configureVendorPublicKeys, sealed server-side), else the embedded
 * tools/install/trusted-update-key.pub shipped with the release. No environment
 * variable is read. The private key stays offline with the vendor and never
 * reaches an installation. While no vendor key is entered every import is refused (fail
 * closed for new entitlements, never a kill-switch for existing use). Forged or unsigned
 * documents are refused here before anything reaches the database.
 * Compatibility door: the signed-license implementation lives in
 * ../common/signed-license (activation 12424 moved it there so Settings,
 * sales-readiness and marketplace share one verifier). This module only
 * re-exports it for existing importers; there is no second implementation
 * and no server-file or environment vendor-key loader here — the vendor
 * key is entered and enabled in Settings > Data > Activation.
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
}

export class SignedLicenseError extends Error {
  constructor(
    readonly code: "unsigned" | "forged" | "no_vendor_key" | "key_mismatch" | "invalid_payload",
    message: string,
  ) {
    super(message);
  }

/** Canonical JSON: object keys sorted at every depth, so signer and verifier hash the same bytes. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;

export function publicKeyFingerprint(pem: string): string {
  const der = createPublicKey(pem).export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("hex");

const KEY_CANDIDATES = [
  "tools/install/trusted-update-key.pub",
  "pmis/tools/install/trusted-update-key.pub",
  "../tools/install/trusted-update-key.pub",
  "../../tools/install/trusted-update-key.pub",
  "../../../tools/install/trusted-update-key.pub",
];

/**
 * The vendor public key PEM, or null when only the release-packaging
 * placeholder is present. Operator trust anchors installed from loadConfig
 * at bootstrap win first (a settings writer must not move the trust root
 * past an operator anchor); with no operator anchor, the key entered on
 * Settings > Security > Trust (sealed server-side) applies, then the
 * shipped key file. An explicit env object is honoured for tests.
 */
let configuredVendorPem: string | undefined;
let configuredLicensePem: string | undefined;

/** Public keys entered on Settings > Security > Trust (sealed server-side,
 * presence flags only on read). Passing undefined clears both. */
export function configureVendorPublicKeys(keys: { vendor_pem?: string; license_pem?: string } | undefined): void {
  const clean = (v?: string) => (v && v.includes("BEGIN PUBLIC KEY") ? v.trim() : undefined);
  configuredVendorPem = clean(keys?.vendor_pem);
  configuredLicensePem = clean(keys?.license_pem);

export function loadVendorPublicKey(env?: NodeJS.ProcessEnv): string | null {
  const inline = (env ? env.SHAM_VENDOR_PUBLIC_KEY_PEM : trustAnchors().vendorPublicKeyPem)?.trim();
  if (inline) return inline.includes("BEGIN PUBLIC KEY") ? inline : null;
  if (configuredVendorPem) return configuredVendorPem;
  const configuredPath = env ? env.SHAM_VENDOR_PUBLIC_KEY_PATH : trustAnchors().vendorPublicKeyPath;
  const paths = configuredPath
    ? [configuredPath]
    : KEY_CANDIDATES.map((p) => join(process.cwd(), p));
  for (const path of paths) {
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    const match = text.match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/);
    if (match) return match[0];
  return null;

 * Trust item 16: the licence key is its own purpose — the licence PEM entered in
 * Trust settings first, the shared vendor key only as the packaging fallback. The update key
 * (trusted-update-key.pub) never has to be the licence key. */
export function loadLicensePublicKey(): string | null {
  if (configuredLicensePem) return configuredLicensePem;
  return loadVendorPublicKey();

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

 * Verify a signed license document offline. Returns the normalized payload plus the signature and
 * signing-key fingerprints (SHA-256) the database records. Throws SignedLicenseError for unsigned,
 * forged, mismatched-key or malformed documents; nothing is imported in those cases.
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
      "No vendor public key is entered yet, so a signed license cannot be verified. Existing use keeps working.",
    );
  let keyFingerprint: string;
  try {
    keyFingerprint = publicKeyFingerprint(publicKeyPem);
  } catch {
    throw new SignedLicenseError("no_vendor_key", "The installed vendor public key is not a readable Ed25519 public key.");
  const trusted = trustedKeyFingerprint.trim().toLowerCase();
  if (trusted && trusted !== keyFingerprint)
      "key_mismatch",
      "The installed vendor public key does not match the trusted key fingerprint in the signed-update trust settings.",
  const purpose = (doc.payload as Record<string, unknown>).purpose;
  if (purpose !== undefined && purpose !== "license")
    throw new SignedLicenseError("forged", "This signed document is not a license (purpose mismatch) and was refused.");
  const payload = parsePayload(doc.payload);
  let signatureBytes: Buffer;
    signatureBytes = Buffer.from(signature, "base64");
    throw new SignedLicenseError("forged", "The license signature is not readable base64.");
  const message = Buffer.from(canonicalJson(doc.payload), "utf8");
  let ok: boolean;
    ok = signatureBytes.length === 64 && verify(null, message, createPublicKey(publicKeyPem), signatureBytes);
    ok = false;
  if (!ok)
      "forged",
      "The license signature does not verify against the vendor public key. The document was refused and recorded.",
    payload,
    signatureFingerprint: createHash("sha256").update(signatureBytes).digest("hex"),
    signingKeyFingerprint: keyFingerprint,

const MANIFEST_CANDIDATES = [
  "integrity-manifest.json",
  "pmis/integrity-manifest.json",
  "../integrity-manifest.json",
  "../../integrity-manifest.json",
  "tools/install/integrity-manifest.json",

 * Integrity status from the integrity manifest file when one is present (read-only; the manifest
 * itself is produced by the integrity tooling). Returns null when no manifest exists, so the
 * caller falls back to the integrity status field in the protection settings.
export function integrityManifestStatus(
  env?: NodeJS.ProcessEnv,
): { status: string; detail: string; checked_at: string | null; source: string } | null {
  const configuredPath = env ? env.SHAM_INTEGRITY_MANIFEST_PATH : trustAnchors().integrityManifestStatusPath;
    : MANIFEST_CANDIDATES.map((p) => join(process.cwd(), p));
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
export {
  canonicalJson,
  integrityManifestStatus,
  isEd25519PublicKeyPem,
  licenseFingerprintDecision,
  publicKeyFingerprint,
  SignedLicenseError,
  verifySignedLicense,
} from '../common/signed-license';
export type { SignedLicensePayload } from '../common/signed-license';
