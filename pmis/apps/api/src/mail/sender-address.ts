/** P-L23: the address of a sender and its domain, read properly. Accepts `a@b.com` and `Name <a@b.com>`; refuses anything with more than one
 * address, a second `@`, a quote or comma in the local part, or a domain that is not a plain host name. The domain is what follows the ONE `@`. */
export function parseSenderAddress(raw: string): { address: string; domain: string } | null {
  let v = (raw ?? '').trim();
  const angle = /^[^<>]*<([^<>]+)>\s*$/.exec(v);
  if (angle) v = angle[1].trim();
  v = v.toLowerCase();
  const m = /^([^\s<>@",;:()\[\]\\]+)@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+)$/.exec(v);
  if (!m) return null;
  return { address: `${m[1]}@${m[2]}`, domain: m[2] };
}
