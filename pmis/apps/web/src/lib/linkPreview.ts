/**
 * 8074: the composer's staged previews. extract + normalize are the one
 * shared owner in the API's src/messages/link-url.ts (jscpd wave 2),
 * matching msg_link_url_normalize (8074); the store door double-checks
 * the hash.
 */
import { extractUrls, hostOf, normalizeUrl } from '../../../../packages/contracts/src/shared/link-url';

export const extractPreviewUrls = extractUrls;
export const normalizePreviewUrl = normalizeUrl;

export async function previewUrlHash(normalized: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The host label of a staged preview chip. */
export const previewDomain = hostOf;
