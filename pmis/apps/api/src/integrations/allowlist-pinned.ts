import { requestPinnedHttpsBody, resolveWebhookUrl } from './pinned-https';

/**
 * Package 7 repair — transport allowlist + pinned proof.
 * Every outbound mail/calendar request goes only to a fixed official host
 * below, resolved once, every address validated public, and connected only
 * to those pinned addresses (resolveWebhookUrl + requestPinnedHttpsBody).
 * Redirects are never followed, so a sealed API key / OAuth token can never
 * be steered to another host by a redirect or a second DNS answer.
 */
export const MAIL_TRANSPORT_ALLOWLIST = [
  'api.resend.com', 'api.sendgrid.com', 'api.mailgun.net', 'api.eu.mailgun.net',
] as const;
export const CALENDAR_TRANSPORT_ALLOWLIST = [
  'accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com',
  'login.microsoftonline.com', 'graph.microsoft.com',
] as const;
export const TRANSPORT_ALLOWLIST = [
  ...MAIL_TRANSPORT_ALLOWLIST, ...CALENDAR_TRANSPORT_ALLOWLIST,
] as const;

/** Pure allowlist proof: https, no credentials, host exactly allowlisted. */
export function transportAllowlistProblem(
  raw: string, allowlist: readonly string[] = TRANSPORT_ALLOWLIST,
): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return 'not_a_url'; }
  if (u.protocol !== 'https:') return 'https_only';
  if (u.username || u.password) return 'credentials_in_url';
  if (u.port && u.port !== '443') return 'port_not_allowed';
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  return allowlist.includes(host) ? null : 'host_not_allowlisted';
}

export interface PinnedTransportResult { status: number; ok: boolean; text: string; host: string; pinnedAddresses: number; headers: Record<string, string> }

/** One allowlisted, DNS-pinned https request. Throws before any socket when
 * the host is not allowlisted; the proof fields name the pinned host/count. */
export async function allowlistPinnedFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string | Buffer; timeoutMs?: number } = {},
  allowlist: readonly string[] = TRANSPORT_ALLOWLIST,
): Promise<PinnedTransportResult> {
  const problem = transportAllowlistProblem(url, allowlist);
  if (problem) throw new Error(`transport refused (${problem}): host is not allowlisted`);
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new Error(`transport refused: ${resolved.error}`);
  const res = await requestPinnedHttpsBody(resolved.target, {
    method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body,
    timeoutMs: init.timeoutMs ?? 15_000, maxResponseBytes: 5 * 1024 * 1024,
  });
  return {
    status: res.status, ok: res.status >= 200 && res.status < 300,
    text: res.body.toString('utf8'), host: resolved.target.host,
    pinnedAddresses: resolved.target.addresses.length,
    headers: res.headers ?? {},
  };
}
