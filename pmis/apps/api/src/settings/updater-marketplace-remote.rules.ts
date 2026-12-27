import { createHash, createPublicKey, verify } from "node:crypto";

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

export interface UpdateFeed { version: string; url: string; sha256: string; released_at: string | null }
export function parseUpdateFeed(raw: Record<string, unknown>, pinnedHost: string): { ok: boolean; feed: UpdateFeed | null; error: string | null } {
  const version = String(raw.version ?? "");
  const url = String(raw.url ?? "");
  const sha256 = String(raw.sha256 ?? "");
  if (!semver(version)) return { ok: false, feed: null, error: "feed version must be semver" };
  if (!/^[0-9a-f]{64}$/.test(sha256)) return { ok: false, feed: null, error: "feed sha256 is required" };
  let host = "";
  try { const u = new URL(url); if (u.protocol !== "https:") throw new Error("https"); host = u.hostname; }
  catch { return { ok: false, feed: null, error: "feed url must be https" }; }
  if (host !== pinnedHost) return { ok: false, feed: null, error: "feed host is not the pinned Settings host" };
  return { ok: true, error: null, feed: { version, url, sha256, released_at: typeof raw.released_at === "string" ? raw.released_at : null } };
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
  const stable = JSON.stringify(Object.fromEntries(Object.entries(config).sort(([a], [b]) => a.localeCompare(b))));
  return createHash("sha256").update(stable).digest("hex");
}
