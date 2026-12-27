/**
 * Link previews (8074): the fetch worker the API triggers after a send. The reader's request path never fetches; this
 * module is the only place the server talks to an outside page, and it does metadata only (Open Graph / <title>), with
 * the SSRF guard, the robots check, the scheme list and the timeout from connect.features.link_previews. The parse is
 * regex-based on purpose: no script ever executes and no HTML parser is pulled in.
 *
 * The URL normalize/hash MUST match public.msg_link_url_normalize in the 8074 migration: lower-case scheme and host,
 * default port dropped, fragment dropped, chat punctuation stripped. The hash is verified against the door's own
 * computation before a store, so a drift here fails loudly instead of writing rows the read door cannot find.
 */
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { isBlockedAddress, requestPinnedUrlBody, resolvePublicUrl } from '../integrations/pinned-https';
import { BAD_HOST, extractUrls, hostOf, normalizeUrl } from './link-url';

export { extractUrls, normalizeUrl };

export const urlHash = (normalized: string): string => createHash('sha256').update(normalized).digest('hex');


export function refusedReason(url: string, allowedSchemes: string[], ownHosts: string[]): 'scheme' | 'blocked' | 'private' | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'blocked';
  }
  const scheme = u.protocol.replace(':', '').toLowerCase();
  if (!allowedSchemes.includes(scheme)) return 'scheme';
  const host = hostOf(url) || u.hostname.toLowerCase();
  if (!host || BAD_HOST.test(host) || ownHosts.includes(host)) return 'private';
  // One central address rule (Strix 2026-12-18): the local list missed NAT64, 6to4,
  // v4-mapped hex, 192.0.0.0/24 and 198.18.0.0/15 that isBlockedAddress refuses.
  const bare = host.replace(/^\[|\]$/g, '');
  if (/^[0-9.]+$/.test(bare) || bare.includes(':')) return isBlockedAddress(bare) ? 'private' : null;
  return null;
}

/** Is a numeric v4/v6 address public? Used after DNS resolution (hostnames are re-checked as addresses). */
export function isPrivateAddress(addr: string): boolean {
  // One central rule (Strix 2026-12-18): the outbound guard's isBlockedAddress covers
  // NAT64, 6to4, v4-mapped in hex form, benchmarking/documentation ranges and fails
  // closed on unparseable text; the local list it replaces covered only part of that.
  return isBlockedAddress(addr.trim().replace(/^\[|\]$/g, ''));
}

export interface FetchOutcome {
  state: 'ok' | 'failed' | 'refused';
  title?: string;
  description?: string;
  image_url?: string;
  site_name?: string;
}

export interface FetcherOptions {
  timeoutMs: number;
  allowedSchemes: string[];
  ownHosts: string[];
  /** Injected in tests; defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
  /** Injected in tests; defaults to node:dns promises lookup. */
  lookupImpl?: (host: string) => Promise<{ address: string }[]>;
}

const OG = (html: string, prop: string): string | undefined => {
  const m = new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]*>`, 'i').exec(html)
    ?? new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:${prop}["'][^>]*>`, 'i').exec(html);
  if (!m) return undefined;
  const tag = m[0];
  const c = /content=["']([^"']*)["']/i.exec(tag);
  return c?.[1]?.trim() || undefined;
};

function robotsTextAllows(text: string, path: string): boolean {
  let applies = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const um = /^user-agent:[ \t]*(\S.*)$/i.exec(line);
    if (um) { applies = um[1]!.trim() === '*' || /almplatform|linkpreview/i.test(um[1]!); continue; }
    const dm = /^disallow:\s*(\S+)$/i.exec(line);
    if (dm && applies && dm[1] !== '' && path.startsWith(dm[1]!)) return false;
  }
  return true;
}

/** A minimal robots.txt pass: honor a `Disallow` that covers our path for any UA group matching us or '*'. */
async function robotsAllow(fetchImpl: typeof fetch, origin: string, path: string, timeoutMs: number): Promise<boolean> {
  try {
    const res = await fetchImpl(`${origin}/robots.txt`, { signal: AbortSignal.timeout(Math.min(timeoutMs, 2000)), redirect: 'error' });
    if (!res.ok) return true; // no robots file (or an error) means allowed
    return robotsTextAllows((await res.text()).slice(0, 64_000), path);
  } catch {
    return true; // a robots fetch that fails must not block the preview
  }
}

const MAX_PREVIEW_REDIRECTS = 5;

/** One pinned GET: resolve once, refuse any non-public address, connect only to the checked
 * addresses (Strix 2026-12-18). The old check-then-fetch resolved the name twice, so a
 * zero-TTL DNS answer could be public at check time and private at connect time. */
async function pinnedGet(url: string, schemes: string[], timeoutMs: number, maxBytes: number):
  Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string } | 'refused' | 'failed'> {
  const resolved = await resolvePublicUrl(url, schemes);
  if ('error' in resolved) return resolved.error === 'host not found' ? 'failed' : 'refused';
  try {
    const res = await requestPinnedUrlBody(resolved.target, {
      method: 'GET', timeoutMs, maxResponseBytes: maxBytes,
      headers: { 'user-agent': 'ALMPlatform-LinkPreview/1.0', accept: 'text/html,application/xhtml+xml' },
    });
    return { status: res.status, headers: res.headers, text: res.body.toString('utf8') };
  } catch {
    return 'failed';
  }
}

async function robotsAllowPinned(origin: string, path: string, schemes: string[], timeoutMs: number): Promise<boolean> {
  const res = await pinnedGet(`${origin}/robots.txt`, schemes, Math.min(timeoutMs, 2000), 64_000);
  if (res === 'refused' || res === 'failed' || res.status < 200 || res.status >= 300) return true;
  return robotsTextAllows(res.text, path);
}

/** One metadata fetch: guard, DNS re-check, robots, GET, OG/title parse. Never throws; the outcome is the row.
 * Redirects are followed by hand (never `redirect: 'follow'`): every hop re-runs the full guard — scheme/host
 * refusal, DNS resolution with private-address refusal, and the robots pass for a new origin — so a public URL
 * cannot bounce the fetcher onto a loopback, RFC-1918, link-local or own host (SSRF via redirect). */
export async function fetchPreview(url: string, opts: FetcherOptions): Promise<FetchOutcome> {
  if (!opts.fetchImpl && !opts.lookupImpl) return fetchPreviewPinned(url, opts);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const lookup = opts.lookupImpl ?? (async (h: string) => {
    const { promises: dns } = await import('node:dns');
    const r = await dns.lookup(h, { all: true });
    return r.map((x) => ({ address: x.address }));
  });
  let current = url;
  let html: string | undefined;
  for (let hop = 0; hop <= MAX_PREVIEW_REDIRECTS; hop++) {
    if (refusedReason(current, opts.allowedSchemes, opts.ownHosts)) return { state: 'refused' };
    const u = new URL(current);
    if (u.username || u.password) return { state: 'refused' };
    try {
      const addrs = await lookup(u.hostname.toLowerCase());
      if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) return { state: 'refused' };
    } catch {
      return { state: 'failed' };
    }
    if (!(await robotsAllow(fetchImpl, u.origin, u.pathname || '/', opts.timeoutMs))) return { state: 'refused' };
    let res: Response;
    try {
      res = await fetchImpl(current, {
        signal: AbortSignal.timeout(opts.timeoutMs),
        redirect: 'manual',
        headers: { 'user-agent': 'ALMPlatform-LinkPreview/1.0', accept: 'text/html,application/xhtml+xml' },
      });
    } catch {
      return { state: 'failed' };
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location || hop === MAX_PREVIEW_REDIRECTS) return { state: 'failed' };
      try { current = new URL(location, current).toString(); } catch { return { state: 'failed' }; }
      continue;
    }
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !/text\/html|application\/xhtml/i.test(type)) return { state: 'failed' };
    try { html = (await res.text()).slice(0, 512_000); } catch { return { state: 'failed' }; }
    break;
  }
  if (html === undefined) return { state: 'failed' };
  return parsePreview(html, opts);
}

function parsePreview(html: string, opts: FetcherOptions): FetchOutcome {
  const titleTag = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  const title = OG(html, 'title') ?? titleTag;
  if (!title) return { state: 'failed' };
  const out: FetchOutcome = { state: 'ok', title: title.slice(0, 300) };
  const description = OG(html, 'description') ?? /<meta[^>]+name=["']description["'][^>]*>/i.exec(html)?.[0]?.match(/content=["']([^"']*)["']/i)?.[1]?.trim();
  if (description) out.description = description.slice(0, 500);
  const image = OG(html, 'image');
  // The image is loaded by the browser, never fetched here: only an IP-literal host is
  // judged as an address (isPrivateAddress fails closed on a hostname, by design).
  const imageHost = image ? hostOf(image) : '';
  if (image && /^https?:\/\//i.test(image) && !refusedReason(image, opts.allowedSchemes, opts.ownHosts) && !(isIP(imageHost) && isPrivateAddress(imageHost))) out.image_url = image.slice(0, 1000);
  const site = OG(html, 'site_name');
  if (site) out.site_name = site.slice(0, 120);
  return out;
}

/** The production path: every hop (robots and page, each redirect) resolves once and connects
 * only to the checked public addresses; no name is ever resolved twice. */
async function fetchPreviewPinned(url: string, opts: FetcherOptions): Promise<FetchOutcome> {
  let current = url;
  let html: string | undefined;
  for (let hop = 0; hop <= MAX_PREVIEW_REDIRECTS; hop++) {
    if (refusedReason(current, opts.allowedSchemes, opts.ownHosts)) return { state: 'refused' };
    const u = new URL(current);
    if (u.username || u.password) return { state: 'refused' };
    if (!(await robotsAllowPinned(u.origin, u.pathname || '/', opts.allowedSchemes, opts.timeoutMs))) return { state: 'refused' };
    const res = await pinnedGet(current, opts.allowedSchemes, opts.timeoutMs, 512_000);
    if (res === 'refused') return { state: 'refused' };
    if (res === 'failed') return { state: 'failed' };
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.location;
      const loc = Array.isArray(location) ? location[0] : location;
      if (!loc || hop === MAX_PREVIEW_REDIRECTS) return { state: 'failed' };
      try { current = new URL(loc, current).toString(); } catch { return { state: 'failed' }; }
      continue;
    }
    const type = String(res.headers['content-type'] ?? '');
    if (res.status < 200 || res.status >= 300 || !/text\/html|application\/xhtml/i.test(type)) return { state: 'failed' };
    html = res.text.slice(0, 512_000);
    break;
  }
  if (html === undefined) return { state: 'failed' };
  return parsePreview(html, opts);
}
