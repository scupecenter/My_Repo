/**
 * Connector/Egress door (one owner): every outbound connector call goes
 * through pinned-https — resolve once, validate every address, connect
 * only to the pinned addresses, never follow redirects, cap the reply.
 * No bare fetch anywhere in connector/AI paths; a connector that needs
 * egress calls `egressPost` and inherits the SSRF/rebinding defence.
 */
import { requestPinnedHttpsBody, resolveWebhookUrl } from './pinned-https';

interface EgressReply { status: number; body: Buffer; headers: Record<string, string> }

/** One pinned HTTPS POST with a hard reply cap. Throws on a refused URL. */
export async function egressPost(
  url: string,
  headers: Record<string, string>,
  body: string,
  opts: { timeoutMs?: number; maxResponseBytes: number },
): Promise<EgressReply> {
  if (!(opts.maxResponseBytes > 0) || opts.maxResponseBytes > 64 * 1024 * 1024) throw new Error('egress: maxResponseBytes 1..64MiB');
  if (opts.timeoutMs !== undefined && (!(opts.timeoutMs > 0) || opts.timeoutMs > 600_000)) throw new Error('egress: timeoutMs 1..600000');
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new Error(`egress refused: ${resolved.error}`);
  return requestPinnedHttpsBody(resolved.target, {
    method: 'POST', headers, body,
    timeoutMs: opts.timeoutMs, maxResponseBytes: opts.maxResponseBytes,
  });
}

/** One pinned HTTPS GET with a hard reply cap (provider credential probes). Throws on a refused URL. */
export async function egressGet(
  url: string,
  headers: Record<string, string>,
  opts: { timeoutMs?: number; maxResponseBytes: number },
): Promise<EgressReply> {
  if (!(opts.maxResponseBytes > 0) || opts.maxResponseBytes > 64 * 1024 * 1024) throw new Error('egress: maxResponseBytes 1..64MiB');
  if (opts.timeoutMs !== undefined && (!(opts.timeoutMs > 0) || opts.timeoutMs > 600_000)) throw new Error('egress: timeoutMs 1..600000');
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new Error(`egress refused: ${resolved.error}`);
  return requestPinnedHttpsBody(resolved.target, {
    method: 'GET', headers,
    timeoutMs: opts.timeoutMs, maxResponseBytes: opts.maxResponseBytes,
  });
}
