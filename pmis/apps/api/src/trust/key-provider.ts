/**
 * Optional HSM/KMS/PKCS#11 key provider (trust item 7): off unless a customer or assurance level
 * imposes it. When imposed, signing goes to the provider and the private key never enters this
 * process; when the provider is unreachable signing stops (fail closed) — there is no silent
 * fallback to a local key. Settings choose the provider per purpose.
 */
export type KeyProviderKind = 'local' | 'hsm' | 'kms' | 'pkcs11';
export interface KeyProviderSettings {
  imposed: boolean;
  by_purpose: Record<string, { provider: KeyProviderKind; key_id?: string; endpoint?: string }>;
}
export const KEY_PROVIDER_DEFAULTS: KeyProviderSettings = { imposed: false, by_purpose: {} };
export function normalizeKeyProviderSettings(raw: unknown): KeyProviderSettings {
  const out: KeyProviderSettings = { imposed: false, by_purpose: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.imposed === 'boolean') out.imposed = r.imposed;
  if (r.by_purpose && typeof r.by_purpose === 'object' && !Array.isArray(r.by_purpose)) {
    for (const [purpose, v] of Object.entries(r.by_purpose as Record<string, unknown>).slice(0, 50)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const s = v as Record<string, unknown>;
      const provider = (['local', 'hsm', 'kms', 'pkcs11'] as const).find((p) => p === s.provider);
      if (!provider) continue;
      out.by_purpose[purpose.slice(0, 80)] = {
        provider,
        key_id: typeof s.key_id === 'string' ? s.key_id.slice(0, 200) : undefined,
        endpoint: typeof s.endpoint === 'string' ? s.endpoint.slice(0, 500) : undefined,
      };
    }
  }
  return out;
}
export interface ExternalSigner {
  /** Sign inside the provider; implementations must never return or accept private key material. */
  sign(input: { provider: Exclude<KeyProviderKind, 'local'>; keyId: string; endpoint: string; message: Buffer }): Promise<Buffer>;
}
export class KeyProviderUnavailable extends Error {}
export async function signWithProvider(
  cfg: KeyProviderSettings, purpose: string, message: Buffer,
  deps: { localSign: (message: Buffer) => Buffer; external?: ExternalSigner },
): Promise<{ signature: Buffer; provider: KeyProviderKind }> {
  const choice = cfg.by_purpose[purpose];
  const provider = choice?.provider ?? 'local';
  if (!cfg.imposed || provider === 'local') {
    if (cfg.imposed && provider === 'local') throw new KeyProviderUnavailable(`A key provider is imposed but purpose ${purpose} is set to local.`);
    return { signature: deps.localSign(message), provider: 'local' };
  }
  if (!choice?.key_id || !choice?.endpoint) throw new KeyProviderUnavailable(`Key provider for ${purpose} needs key_id and endpoint.`);
  if (!deps.external) throw new KeyProviderUnavailable(`Key provider ${provider} for ${purpose} is not connected; signing stops.`);
  try {
    const signature = await deps.external.sign({ provider, keyId: choice.key_id, endpoint: choice.endpoint, message });
    return { signature, provider };
  } catch (e) {
    throw new KeyProviderUnavailable(`Key provider ${provider} for ${purpose} failed; signing stops without local fallback. (${(e as Error).message})`);
  }
}

/**
 * The connected external signer (activation-only): the admin enters the provider endpoint and key
 * id in Settings > Security > Trust and this door signs through it — POST {key_id, provider,
 * message_b64} to the endpoint, expecting {signature_b64}. No code change per customer; a provider
 * that cannot answer fails closed through signWithProvider, never a silent local fallback.
 */
export function httpExternalSigner(fetchFn: typeof fetch = fetch, secret?: string | null): ExternalSigner {
  return {
    async sign({ provider, keyId, endpoint, message }) {
      const url = new URL(endpoint);
      if (url.protocol !== 'https:') throw new KeyProviderUnavailable('Key provider endpoint must be https.');
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
        body: JSON.stringify({ provider, key_id: keyId, message_b64: message.toString('base64') }),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new KeyProviderUnavailable(`Key provider answered ${res.status}.`);
      const body = (await res.json().catch(() => null)) as { signature_b64?: unknown } | null;
      if (!body || typeof body.signature_b64 !== 'string' || !body.signature_b64) {
        throw new KeyProviderUnavailable('Key provider answered without a signature.');
      }
      return Buffer.from(body.signature_b64, 'base64');
    },
  };
}

/**
 * The production external signer: the admin-entered endpoint is resolved once through the
 * platform SSRF guard and the request connects only to those validated public addresses
 * (resolveWebhookUrl + requestPinnedHttpsBody from integrations/outbound.service, injected
 * here so this module stays pure). Redirects are never followed, a private/metadata address
 * is refused before any secret is sent, and a provider that cannot answer fails closed.
 */
export interface PinnedTransport {
  resolve(raw: string): Promise<{ target: unknown } | { error: string }>;
  request(target: unknown, opts: { method: string; headers: Record<string, string>; body: string; timeoutMs: number; maxResponseBytes: number }): Promise<{ status: number; body: Buffer }>;
}
export function pinnedExternalSigner(transport: PinnedTransport, secret?: string | null): ExternalSigner {
  return {
    async sign({ provider, keyId, endpoint, message }) {
      const resolved = await transport.resolve(endpoint);
      if ('error' in resolved) throw new KeyProviderUnavailable(`Key provider endpoint refused: ${resolved.error}.`);
      const res = await transport.request(resolved.target, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
        body: JSON.stringify({ provider, key_id: keyId, message_b64: message.toString('base64') }),
        timeoutMs: 15000,
        maxResponseBytes: 65536,
      });
      if (res.status < 200 || res.status >= 300) throw new KeyProviderUnavailable(`Key provider answered ${res.status}.`);
      const body = (() => { try { return JSON.parse(res.body.toString('utf8')) as { signature_b64?: unknown }; } catch { return null; } })();
      if (!body || typeof body.signature_b64 !== 'string' || !body.signature_b64) {
        throw new KeyProviderUnavailable('Key provider answered without a signature.');
      }
      return Buffer.from(body.signature_b64, 'base64');
    },
  };
}
