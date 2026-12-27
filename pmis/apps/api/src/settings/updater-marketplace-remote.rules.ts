import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";

/**
 * Packages 34/41 marketplace side (carrier #3345): Updater + Support centre
 * feed test with per-request pinning and the host fixed from Settings (no
 * config file in the activation path), plus the signed remote App
 * Marketplace catalog: download and remote update check over the existing
 * marketplace package door. Pure verdict layer; secrets sealed, OFF default.
 */
const semver = (v: string): number[] | null => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

export interface UpdateFeed { version: string; url: string; sha256: string; size: number | null; support_centre_url: string | null; released_at: string | null; signature: string | null }

/** Field mapping (point 6): feed names and signed-manifest names map onto one
 * shape; both present and differing is a conflict and is refused, never
 * silently preferred. */
function mappedField(raw: Record<string, unknown>, a: string, b: string): { value: string; conflict: boolean } {
  const va = String(raw[a] ?? ""); const vb = String(raw[b] ?? "");
  return { value: va || vb, conflict: Boolean(va && vb && va !== vb) };
}

export function parseUpdateFeed(raw: Record<string, unknown>, pinnedHost: string): { ok: boolean; feed: UpdateFeed | null; error: string | null } {
  const version = String(raw.version ?? "");
  const urlField = mappedField(raw, "url", "package_url");
  const shaField = mappedField(raw, "sha256", "package_sha256");
  const supportField = mappedField(raw, "support_centre_url", "support_url");
  const sizeConflict = raw.package_size !== undefined && raw.size !== undefined && raw.package_size !== raw.size;
  if (urlField.conflict || shaField.conflict || supportField.conflict || sizeConflict) {
    return { ok: false, feed: null, error: "feed field conflict: mapped feed/manifest names disagree (url, sha256, size or support link)" };
  }
  const url = urlField.value;
  const sha256 = shaField.value;
  if (!semver(version)) return { ok: false, feed: null, error: "feed version must be semver" };
  if (!/^[0-9a-f]{64}$/.test(sha256)) return { ok: false, feed: null, error: "feed sha256 is required" };
  let host = "";
  try { const u = new URL(url); if (u.protocol !== "https:") throw new Error("https"); host = u.hostname; }
  catch { return { ok: false, feed: null, error: "feed url must be https" }; }
  if (host !== pinnedHost) return { ok: false, feed: null, error: "feed host is not the pinned Settings host" };
  const sizeRaw = raw.package_size ?? raw.size;
  const size = Number.isSafeInteger(sizeRaw) && (sizeRaw as number) > 0 ? (sizeRaw as number) : null;
  if (sizeRaw !== undefined && size === null) return { ok: false, feed: null, error: "feed package_size must be a positive integer" };
  const support = supportField.value;
  if (support && !supportLinkVerdict(support).ok) return { ok: false, feed: null, error: "feed support_centre_url must be a usable https support link" };
  return { ok: true, error: null, feed: { version, url, sha256, size, support_centre_url: support || null, released_at: typeof raw.released_at === "string" ? raw.released_at : null, signature: typeof raw.signature === "string" && raw.signature ? raw.signature : null } };
}

export function remoteUpdateVerdict(current: string, candidate: string): { update: boolean; error: string | null } {
  const a = semver(current); const b = semver(candidate);
  if (!a || !b) return { update: false, error: "semver required" };
  for (let i = 0; i < 3; i++) {
    if ((b[i] ?? 0) > (a[i] ?? 0)) return { update: true, error: null };
    if ((b[i] ?? 0) < (a[i] ?? 0)) return { update: false, error: null };
  }
  return { update: false, error: null };
}

/** Ed25519 vendor signature over the exact catalog bytes (same key as packages). */
export function verifyCatalogSignature(catalogJson: string, signatureBase64: string, vendorPublicKeyPem: string): boolean {
  try {
    return verify(null, Buffer.from(catalogJson, "utf8"), createPublicKey(vendorPublicKeyPem), Buffer.from(signatureBase64, "base64"));
  } catch { return false; }
}

export function catalogEntryVerdict(
  entry: { key?: string; version?: number; download_url?: string; sha256?: string },
  pinnedHost: string,
): { ok: boolean; error: string | null } {
  if (!entry.key || !Number.isInteger(entry.version)) return { ok: false, error: "key and integer version required" };
  if (!/^[0-9a-f]{64}$/.test(entry.sha256 ?? "")) return { ok: false, error: "sha256 required" };
  try {
    const u = new URL(entry.download_url ?? "");
    if (u.protocol !== "https:" || u.hostname !== pinnedHost) return { ok: false, error: "download must be https on the pinned host" };
  } catch { return { ok: false, error: "download_url must be a URL" }; }
  return { ok: true, error: null };
}

export function feedConfigFingerprint(config: Record<string, unknown>): string {
  // Normalised shape only: tested_fingerprint/secret_enc never enter, secret
  // presence does, so a stored config fingerprints like the tested candidate.
  const n = normaliseFeedConfig(config);
  const stable = JSON.stringify({ ...n, secret_configured: Boolean(config.secret_enc) || config.secret_configured === true,
    catalog_url: String(config.catalog_url ?? "") || null,
    vendor_key_configured: Boolean(config.vendor_public_key_pem) || config.vendor_key_configured === true });
  return createHash("sha256").update(stable).digest("hex");
}

/** The one normalised updater.feed shape every fingerprint is taken over. */
export interface FeedConfigValue { enabled: boolean; host: string | null; feed_url: string | null; support_centre_url: string | null }
export function normaliseFeedConfig(raw: Record<string, unknown>): FeedConfigValue {
  const str = (v: unknown): string | null => (String(v ?? "").trim() ? String(v).trim() : null);
  return { enabled: raw.enabled === true, host: str(raw.host), feed_url: str(raw.feed_url), support_centre_url: str(raw.support_centre_url) };
}

/** Test fingerprint enforcement (point 4): a missing or stale fingerprint
 * refuses the action before anything is fetched or enabled. */
export function testFingerprintVerdict(expected: string, provided: string): { ok: boolean; error: string | null } {
  if (!/^[0-9a-f]{64}$/.test(provided ?? "")) return { ok: false, error: "a Test fingerprint is required: run Test on this exact config first" };
  const a = Buffer.from(expected); const b = Buffer.from(provided);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, error: "Test fingerprint does not match this config: the config changed after Test, run Test again" };
  }
  return { ok: true, error: null };
}

/** Support-centre link verdict: https only, no credentials, never a private
 * or loopback literal (the link is opened by the browser, never fetched by
 * the server unless it sits on the pinned feed host). */
export function supportLinkVerdict(raw: string): { ok: boolean; error: string | null; url: string | null } {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return { ok: false, error: "support_centre_url is not a URL", url: null }; }
  if (u.protocol !== "https:") return { ok: false, error: "support_centre_url must be https", url: null };
  if (u.username || u.password) return { ok: false, error: "support_centre_url must not carry credentials", url: null };
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  const privateV4 = v4 !== null && (() => { const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 168))
      || (a === 198 && (b === 18 || b === 19)); })();
  const mappedV4 = host.startsWith("::ffff:") ? host.slice(7) : "";
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host === "::1" || host === "::"
    || privateV4 || /^f[cd][0-9a-f]{2}:/.test(host) || host.startsWith("fe80:")
    || (mappedV4 !== "" && !supportLinkVerdict(`https://${mappedV4}/`).ok)) {
    return { ok: false, error: "support_centre_url must not point at a private or loopback address", url: null };
  }
  return { ok: true, error: null, url: u.toString() };
}

/** Downloaded package verdict: the actual bytes must match the feed sha256
 * (and declared size) before any apply is approved. */
export function downloadVerdict(feed: { sha256: string; size: number | null }, pkg: Buffer): { ok: boolean; error: string | null; sha256: string; bytes: number } {
  const sha256 = createHash("sha256").update(pkg).digest("hex");
  if (pkg.length === 0) return { ok: false, error: "downloaded update package is empty", sha256, bytes: 0 };
  if (feed.size !== null && pkg.length !== feed.size) {
    return { ok: false, error: `downloaded update package size ${pkg.length} does not match the feed size ${feed.size}`, sha256, bytes: pkg.length };
  }
  if (sha256 !== feed.sha256) return { ok: false, error: "downloaded update package sha256 does not match the feed; refused", sha256, bytes: pkg.length };
  return { ok: true, error: null, sha256, bytes: pkg.length };
}

/** Bounded pagination over a feed releases list (point 6, native feature). */
export function paginateReleases(releases: unknown, page: unknown, pageSize: unknown): { items: unknown[]; page: number; page_size: number; total: number; pages: number } {
  const list = Array.isArray(releases) ? releases : [];
  const size = Math.min(100, Math.max(1, Number.isSafeInteger(pageSize) ? (pageSize as number) : 20));
  const pages = Math.max(1, Math.ceil(list.length / size));
  const p = Math.max(1, Number.isSafeInteger(page) ? (page as number) : 1);
  return { items: list.slice((p - 1) * size, p * size), page: p, page_size: size, total: list.length, pages };
}

/** Canonical JSON exactly as the host updater / updater-core sign it. */
export function canonicalFeedJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) as string;
  if (Array.isArray(value)) return `[${value.map(canonicalFeedJson).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((k) => `${JSON.stringify(k)}:${canonicalFeedJson(o[k])}`).join(",")}}`;
}

/** Apply authenticity: the feed must be a signed manifest (Ed25519 over the
 * canonical unsigned bytes, key from Settings updater.signing_public_key)
 * with a declared package_size; an unsigned feed is never applied, however
 * well its sha256 matches bytes from the same unsigned source. */
export function signedFeedVerdict(raw: Record<string, unknown>, feed: UpdateFeed, publicKeyPem: string): { ok: boolean; error: string | null } {
  if (!feed.signature) return { ok: false, error: "update feed is unsigned: apply refused" };
  if (feed.size === null) return { ok: false, error: "signed update manifest must declare package_size: apply refused" };
  if (!publicKeyPem.trim()) return { ok: false, error: "no updater signing public key in Settings (updater.signing_public_key): apply refused" };
  const { signature, ...unsigned } = raw;
  try {
    const ok = verify(null, Buffer.from(canonicalFeedJson(unsigned), "utf8"),
      createPublicKey(publicKeyPem), Buffer.from(String(signature), "base64"));
    return ok ? { ok: true, error: null } : { ok: false, error: "update manifest signature does not verify: apply refused" };
  } catch { return { ok: false, error: "update manifest signature does not verify: apply refused" }; }
}
