import { z } from 'zod';

/**
 * TEST2-20 (FE08) server side: a user-supplied link that the web app later renders as an href is
 * accepted at save time only as an https URL or as an internal absolute path. Every other scheme
 * (javascript:, data:, vbscript:, file:, blob:, http:, protocol-relative //host, backslash tricks,
 * control characters and embedded whitespace) is refused here, so a stored row can never carry a
 * dangerous href even if a client forgets its own safeHref. The empty string stays allowed where
 * the field itself is optional; callers keep their own max length.
 */
export function isSafeLink(value: string): boolean {
  const v = value.trim();
  if (v === '') return true;
  // No whitespace or control characters anywhere: browsers strip some of them before parsing the
  // scheme, which is how "java\tscript:" and friends slip past a naive prefix check.
  if (/\s/.test(v)) return false;
  for (let i = 0; i < v.length; i += 1) {
    const code = v.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  if (v.includes('\\')) return false;
  if (v.startsWith('/')) {
    // Internal absolute path only: "//host" is protocol-relative and leaves the system.
    return !v.startsWith('//');
  }
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.hostname !== '';
}

/** Zod schema for a stored link field: trimmed, length-capped, https or internal path only. */
export const safeLinkSchema = (max: number) =>
  z.string().trim().max(max).refine(isSafeLink, 'A link must be an https URL or an internal path starting with /.');
