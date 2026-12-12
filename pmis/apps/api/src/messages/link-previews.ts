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

/** The URLs a chat body carries, in text order, duplicates kept (the caller dedups). Mirrors the door's regex. */
export function extractUrls(body: string): string[] {
  const out: string[] = [];
  const re = /https?:\/\/[^\s<>"']+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) out.push(m[0]);
  return out;
}

/** The same normalization as msg_link_url_normalize: keep this in sync; the store door double-checks the hash. */
export function normalizeUrl(raw: string): string {
  let u = raw.trim().replace(/[.,!?;:]+$/, '');
  const opens = (u.match(/\(/g) ?? []).length;
  let closes = (u.match(/\)/g) ?? []).length;
  while (/[)\]]$/.test(u) && closes > opens) { u = u.slice(0, -1); closes -= 1; }
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(.*)$/.exec(u);
  if (!m) return u;
  const scheme = m[1]!.toLowerCase();
  const rest = m[2]!;
  let host = rest.split('/')[0]!.toLowerCase();
  const path = rest.includes('/') ? rest.slice(rest.indexOf('/')) : '';
  const port = /:([0-9]+)$/.exec(host);
  if (port && ((scheme === 'https' && port[1] === '443') || (scheme === 'http' && port[1] === '80'))) host = host.slice(0, host.length - port[0].length);
  const hashlessPath = path.split('#')[0]!;
  return `${scheme}://${host}${hashlessPath}`;
}

export const urlHash = (normalized: string): string => createHash('sha256').update(normalized).digest('hex');

export const hostOf = (url: string): string => {
  const m = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/]*)/.exec(url);
  return (m?.[1] ?? '').split(':')[0]!.toLowerCase();
};

/** SSRF guard: refuses loopback, RFC-1918, link-local, CGNAT, unspecified and obvious internal suffixes, plus the
 * organization's own hosts (they render as internal cards from app data, never a fetch). Hostnames that resolve to a
 * private address are refused after the DNS lookup in fetchPreview - a name is checked again once it is an address. */
const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2[0-9]|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./, /^0\./, /^169\.254\./];
const BAD_HOST = /^(localhost|.*\.(localhost|internal|local|lan|corp|home))$/i;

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
  const a = addr.trim().replace(/^\[|\]$/g, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) return PRIVATE_V4.some((r) => r.test(a)) || /^224\./.test(a) || /^240\./.test(a);
  const v6 = a.toLowerCase();
  return v6 === '::1' || v6 === '::' || v6.startsWith('fe80') || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('::ffff:10.') || v6.startsWith('::ffff:127.') || v6.startsWith('::ffff:192.168.') || /^::ffff:172\.(1[6-9]|2[0-9]|3[01])\./.test(v6);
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

/** A minimal robots.txt pass: honor a `Disallow` that covers our path for any UA group matching us or '*'. */
async function robotsAllow(fetchImpl: typeof fetch, origin: string, path: string, timeoutMs: number): Promise<boolean> {
  try {
    const res = await fetchImpl(`${origin}/robots.txt`, { signal: AbortSignal.timeout(Math.min(timeoutMs, 2000)), redirect: 'error' });
    if (!res.ok) return true; // no robots file (or an error) means allowed
    const text = (await res.text()).slice(0, 64_000);
    let applies = false;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      const um = /^user-agent:\s*(.+)$/i.exec(line);
      if (um) { applies = um[1]!.trim() === '*' || /pmis|sham/i.test(um[1]!); continue; }
      const dm = /^disallow:\s*(\S+)$/i.exec(line);
      if (dm && applies && dm[1] !== '' && path.startsWith(dm[1]!)) return false;
    }
    return true;
  } catch {
    return true; // a robots fetch that fails must not block the preview
  }
}

export const MAX_PREVIEW_REDIRECTS = 5;

/** One metadata fetch: guard, DNS re-check, robots, GET, OG/title parse. Never throws; the outcome is the row.
 * Redirects are followed by hand (never `redirect: 'follow'`): every hop re-runs the full guard — scheme/host
 * refusal, DNS resolution with private-address refusal, and the robots pass for a new origin — so a public URL
 * cannot bounce the fetcher onto a loopback, RFC-1918, link-local or own host (SSRF via redirect). */
export async function fetchPreview(url: string, opts: FetcherOptions): Promise<FetchOutcome> {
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
        headers: { 'user-agent': 'ShamPMIS-LinkPreview/1.0', accept: 'text/html,application/xhtml+xml' },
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
  const titleTag = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  const title = OG(html, 'title') ?? titleTag;
  if (!title) return { state: 'failed' };
  const out: FetchOutcome = { state: 'ok', title: title.slice(0, 300) };
  const description = OG(html, 'description') ?? /<meta[^>]+name=["']description["'][^>]*>/i.exec(html)?.[0]?.match(/content=["']([^"']*)["']/i)?.[1]?.trim();
  if (description) out.description = description.slice(0, 500);
  const image = OG(html, 'image');
  if (image && /^https?:\/\//i.test(image) && !refusedReason(image, opts.allowedSchemes, opts.ownHosts) && !isPrivateAddress(hostOf(image))) out.image_url = image.slice(0, 1000);
  const site = OG(html, 'site_name');
  if (site) out.site_name = site.slice(0, 120);
  return out;
}
