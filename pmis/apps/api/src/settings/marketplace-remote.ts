import { createHash } from 'node:crypto';

/**
 * Remote App Marketplace catalog mapping (package 41). Pure: the signed
 * vendor catalog page in, validated items with update flags out. Only https
 * download URLs and semver versions survive; pagination is cursor-based
 * with no 100-item ceiling. There is no catalog secret: authenticity is the
 * vendor signature verified by the caller against license.vendor_key.
 */
type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}) as Json;
const arr = (v: unknown): Json[] =>
  (Array.isArray(v) ? v.filter((e) => typeof e === 'object' && e !== null) : []) as Json[];
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const VERSION = /^\d+\.\d+\.\d+$/;

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

export interface RemoteCatalogItem {
  key: string; version: string; name_en: string; name_ar: string | null;
  download_url: string; checksum_sha256: string | null;
  installed_version: string | null; update_available: boolean;
}

export function normaliseRemoteCatalog(payload: Json, installed: Record<string, string>):
  { items: RemoteCatalogItem[]; next_cursor: string | null } {
  const items: RemoteCatalogItem[] = [];
  for (const raw of arr(payload.items ?? payload.data ?? payload.packages)) {
    const key = str(raw.key);
    const version = str(raw.version);
    const downloadUrl = str(raw.download_url ?? raw.url);
    if (!/^[a-z][a-z0-9_-]{1,60}$/.test(key) || !VERSION.test(version)) continue;
    let url: URL;
    try { url = new URL(downloadUrl); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password) continue;
    const checksum = str(raw.checksum_sha256 ?? raw.checksum).toLowerCase();
    const installedVersion = installed[key] ?? null;
    items.push({
      key, version,
      name_en: str(raw.name_en) || key,
      name_ar: str(raw.name_ar) || null,
      download_url: downloadUrl,
      checksum_sha256: /^[0-9a-f]{64}$/.test(checksum) ? checksum : null,
      installed_version: installedVersion,
      update_available: installedVersion !== null && compareVersions(version, installedVersion) > 0,
    });
  }
  const cursor = str(payload.next_cursor ?? payload.next_page_token);
  return { items, next_cursor: cursor || null };
}

/** Binds the exact catalog URL a Test probed; no secret exists to bind. */
export function remoteCatalogFingerprint(catalogUrl: string): string {
  return createHash('sha256')
    .update(`marketplace-remote|${catalogUrl}`, 'utf8')
    .digest('hex').slice(0, 32);
}
