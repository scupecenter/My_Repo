/**
 * 8074: the composer's staged previews. extract + normalize here are the client copy of the API's
 * src/messages/link-previews.ts and of msg_link_url_normalize (8074): keep the three in sync, the store door
 * double-checks the hash.
 */
export function extractPreviewUrls(body: string): string[] {
  const out: string[] = [];
  const re = /https?:\/\/[^\s<>"']+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) out.push(m[0]);
  return out;
}

export function normalizePreviewUrl(raw: string): string {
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

export async function previewUrlHash(normalized: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The host label of a staged preview chip. */
export function previewDomain(normalized: string): string {
  const m = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/]*)/.exec(normalized);
  return (m?.[1] ?? '').split(':')[0]!.toLowerCase();
}
