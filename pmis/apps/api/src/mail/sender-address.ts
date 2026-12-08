/** P-L23: the address of a sender and its domain, read properly. Accepts `a@b.com` and `Name <a@b.com>`; refuses anything with more than one
 * address, a second `@`, a quote or comma in the local part, or a domain that is not a plain host name. The domain is what follows the ONE `@`. */
export function parseSenderAddress(raw: string): { address: string; domain: string } | null {
  let v = (raw ?? '').trim();
  const angle = /^[^<>]*<([^<>]+)>\s*$/.exec(v);
  if (angle) v = angle[1]!.trim();
  v = v.toLowerCase();
  const m = /^([^\s<>@",;:()\[\]\\]+)@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+)$/.exec(v);
  if (!m) return null;
  return { address: `${m[1]}@${m[2]}`, domain: m[2]! };
}

/** SEC-PL-3443: DKIM alignment (relaxed). The signing domain must be the sender's domain, or a parent or a subdomain of it; a parent needs at least two labels, so a bare suffix never aligns. */
export function dkimAligned(fromDomain: string | undefined, signer: string | undefined): boolean {
  if (!fromDomain || !signer) return false;
  const d = signer.trim().toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(d)) return false;
  return d === fromDomain || fromDomain.endsWith(`.${d}`) || d.endsWith(`.${fromDomain}`);
}

/** SEC-PL-3443: sender authentication is required when the address asks for it, when there is no sender list (the From is then only "an active user"), and whenever the list holds a whole-domain entry (@example.com): anyone can write such a From. Fails closed. */
export function senderAuthRequired(requireAuth: boolean, allowedSenders: readonly string[]): boolean {
  return requireAuth || allowedSenders.length === 0 || allowedSenders.some((s) => s.trim().startsWith('@'));
}
