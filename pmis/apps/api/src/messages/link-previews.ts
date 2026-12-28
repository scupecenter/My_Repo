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
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { isBlockedAddress, pinnedLookup, type PinnedAddress } from '../integrations/pinned-https';
import { BAD_HOST, PRIVATE_V4, extractUrls, hostOf, normalizeUrl } from './link-url';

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
  const host = u.hostname.toLowerCase();
  if (!host || BAD_HOST.test(host) || ownHosts.includes(host)) return 'private';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && PRIVATE_V4.some((r) => r.test(host))) return 'private';
  if (host === '[::1]' || host === '::1' || host.startsWith('[fe80') || host.startsWith('fe80') || host === '[::]' || host === '::') return 'private';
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

interface PinnedResponse { status: number; headers: Record<string, string>; text: string }

/**
 * One GET connected only to already-validated addresses (Strix 2026-12-18): the socket
 * resolves through pinnedLookup, so a second DNS answer (rebinding, TTL 0) can never
 * steer the connection to a private address after the check. Redirects are returned,
 * never followed here; the caller re-runs the whole guard per hop. Body is capped.
 */
function pinnedGet(url: URL, addresses: PinnedAddress[], timeoutMs: number, maxBytes: number): Promise<PinnedResponse> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const isHttps = url.protocol === 'https:';
  return new Promise((resolve, reject) => {
    const req = (isHttps ? httpsRequest : httpRequest)({
      protocol: url.protocol, hostname: host,
      port: url.port ? Number(url.port) : isHttps ? 443 : 80,
      path: `${url.pathname}${url.search}`, method: 'GET', agent: false,
      servername: isIP(host) ? undefined : host, rejectUnauthorized: true,
      lookup: pinnedLookup(addresses) as unknown as LookupFunction,
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'user-agent': 'Workspace-LinkPreview/1.0', accept: 'text/html,application/xhtml+xml', host: `${isIP(host) === 6 ? `[${host}]` : host}${url.port ? `:${url.port}` : ''}` },
    }, (res) => {
      const chunks: Buffer[] = []; let total = 0;
      res.on('data', (c: Buffer) => { total += c.length; if (total <= maxBytes) chunks.push(c); });
      res.on('end', () => resolve({
        status: res.statusCode ?? 0,
        headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v ?? '')])),
        text: Buffer.concat(chunks).toString('utf8').slice(0, maxBytes),
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

/** A minimal robots.txt pass: honor a `Disallow` that covers our path for any UA group matching us or '*'. */
async function robotsAllow(get: (origin: string) => Promise<PinnedResponse>, origin: string, path: string): Promise<boolean> {
  try {
    const res = await get(origin);
    if (res.status < 200 || res.status >= 300) return true; // no robots file (or an error) means allowed
    const text = res.text.slice(0, 64_000);
    let applies = false;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      const um = /^user-agent:[ \t]*(\S.*)$/i.exec(line);
      if (um) { applies = um[1]!.trim() === '*' || /pmis|workspace/i.test(um[1]!); continue; }
      const dm = /^disallow:\s*(\S+)$/i.exec(line);
      if (dm && applies && dm[1] !== '' && path.startsWith(dm[1]!)) return false;
    }
    return true;
  } catch {
    return true; // a robots fetch that fails must not block the preview
  }
}

const MAX_PREVIEW_REDIRECTS = 5;

/** One metadata fetch: guard, DNS re-check, robots, GET, OG/title parse. Never throws; the outcome is the row.
 * Redirects are followed by hand (never `redirect: 'follow'`): every hop re-runs the full guard — scheme/host
 * refusal, DNS resolution with private-address refusal, and the robots pass for a new origin — so a public URL
 * cannot bounce the fetcher onto a loopback, RFC-1918, link-local or own host (SSRF via redirect). */
export async function fetchPreview(url: string, opts: FetcherOptions): Promise<FetchOutcome> {
  const lookup = opts.lookupImpl ?? (async (h: string) => {
    const { promises: dns } = await import('node:dns');
    const r = await dns.lookup(h, { all: true, verbatim: true });
    return r.map((x) => ({ address: x.address }));
  });
  let current = url;
  let html: string | undefined;
  for (let hop = 0; hop <= MAX_PREVIEW_REDIRECTS; hop++) {
    if (refusedReason(current, opts.allowedSchemes, opts.ownHosts)) return { state: 'refused' };
    const u = new URL(current);
    if (u.username || u.password) return { state: 'refused' };
    let addresses: PinnedAddress[];
    try {
      const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      const literal = isIP(host);
      const addrs = literal ? [{ address: host }] : await lookup(host);
      if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) return { state: 'refused' };
      addresses = addrs.map((a) => ({ address: a.address, family: (isIP(a.address) === 6 ? 6 : 4) as 4 | 6 }));
    } catch {
      return { state: 'failed' };
    }
    // Injected fetch (tests) keeps the old shape; the real path is pinned to `addresses`
    // for both robots.txt and the page, so check and connection cannot disagree.
    const get = async (target: string, maxBytes: number): Promise<PinnedResponse> => {
      if (opts.fetchImpl) {
        const r = await opts.fetchImpl(target, {
          signal: AbortSignal.timeout(opts.timeoutMs), redirect: 'manual',
          headers: { 'user-agent': 'Workspace-LinkPreview/1.0', accept: 'text/html,application/xhtml+xml' },
        });
        return { status: r.status, headers: Object.fromEntries(r.headers.entries()), text: (await r.text()).slice(0, maxBytes) };
      }
      return pinnedGet(new URL(target), addresses, opts.timeoutMs, maxBytes);
    };
    if (!(await robotsAllow((origin) => get(`${origin}/robots.txt`, 64_000), u.origin, u.pathname || '/'))) return { state: 'refused' };
    let res: PinnedResponse;
    try {
      res = await get(current, 512_000);
    } catch {
      return { state: 'failed' };
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers['location'];
      if (!location || hop === MAX_PREVIEW_REDIRECTS) return { state: 'failed' };
      try { current = new URL(location, current).toString(); } catch { return { state: 'failed' }; }
      continue;
    }
    const type = res.headers['content-type'] ?? '';
    if (res.status < 200 || res.status >= 300 || !/text\/html|application\/xhtml/i.test(type)) return { state: 'failed' };
    html = res.text.slice(0, 512_000);
    break;
  }
  if (html === undefined) return { state: 'failed' };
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
