/**
 * Link-preview URL rules (8074), one owner for API and web (jscpd wave 2):
 * pure functions, no framework or I/O. The normalize/hash MUST match
 * public.msg_link_url_normalize in the 8074 migration: lower-case scheme
 * and host, default port dropped, fragment dropped, chat punctuation
 * stripped. The hash is verified against the door's own computation
 * before a store, so a drift here fails loudly instead of writing rows
 * the read door cannot find.
 */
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
  let u = raw.trim().replace(/^[.,!?;:]+$/, '').replace(/([^.,!?;:])[.,!?;:]+$/, '$1');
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

export const hostOf = (url: string): string => {
  const m = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/]*)/.exec(url);
  return (m?.[1] ?? '').split(':')[0]!.toLowerCase();
};

/** SSRF guard: refuses loopback, RFC-1918, link-local, CGNAT, unspecified and obvious internal suffixes, plus the
 * organization's own hosts (they render as internal cards from app data, never a fetch). Hostnames that resolve to a
 * private address are refused after the DNS lookup in fetchPreview - a name is checked again once it is an address. */
export const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2[0-9]|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./, /^0\./, /^169\.254\./];
export const BAD_HOST = /^(localhost|.*\.(localhost|internal|local|lan|corp|home))$/i;

