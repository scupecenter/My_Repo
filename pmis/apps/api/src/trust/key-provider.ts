/**
 * Optional HSM/KMS/PKCS#11 key provider (trust item 7): off unless a customer or assurance level
 * imposes it. When imposed, signing goes to the provider and the private key never enters this
 * process; when the provider is unreachable signing stops (fail closed) — there is no silent
 * fallback to a local key. Settings choose the provider per purpose.
 */
export type KeyProviderKind = 'local' | 'hsm' | 'kms' | 'pkcs11' | 'aws_kms' | 'azure_key_vault' | 'gcp_kms' | 'vault';
export interface KeyProviderSettings {
  imposed: boolean;
  by_purpose: Record<string, { provider: KeyProviderKind; key_id?: string; endpoint?: string; key_version?: number; algorithm?: string; region?: string }>;
}
export const KEY_PROVIDER_DEFAULTS: KeyProviderSettings = { imposed: false, by_purpose: {} };
export function normalizeKeyProviderSettings(raw: unknown): KeyProviderSettings {
  const out: KeyProviderSettings = { imposed: KEY_PROVIDER_DEFAULTS.imposed, by_purpose: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.imposed === 'boolean') out.imposed = r.imposed;
  if (r.by_purpose && typeof r.by_purpose === 'object' && !Array.isArray(r.by_purpose)) {
    for (const [purpose, v] of Object.entries(r.by_purpose as Record<string, unknown>).slice(0, 50)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const s = v as Record<string, unknown>;
      const provider = (['local', 'hsm', 'kms', 'pkcs11', 'aws_kms', 'azure_key_vault', 'gcp_kms', 'vault'] as const).find((p) => p === s.provider);
      if (!provider) continue;
      out.by_purpose[purpose.slice(0, 80)] = {
        provider,
        key_id: typeof s.key_id === 'string' ? s.key_id.slice(0, 200) : undefined,
        endpoint: typeof s.endpoint === 'string' ? s.endpoint.slice(0, 500) : undefined,
        key_version: typeof s.key_version === 'number' && Number.isInteger(s.key_version) && s.key_version >= 1
          ? Math.min(s.key_version, 1000000) : undefined,
        algorithm: typeof s.algorithm === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(s.algorithm) ? s.algorithm : undefined,
        region: typeof s.region === 'string' && /^[a-z]{2}-[a-z]+-\d$/.test(s.region) ? s.region : undefined,
      };
    }
  }
  return out;
}
export interface ExternalSigner {
  /** Sign inside the provider; implementations must never return or accept private key material. */
  sign(input: { provider: Exclude<KeyProviderKind, 'local'>; keyId: string; endpoint: string; keyVersion?: number; algorithm?: string; region?: string; message: Buffer }): Promise<Buffer>;
  /** Verify inside the provider (old artefacts after rotation); absent means verification fails closed. */
  verify?(input: { provider: Exclude<KeyProviderKind, 'local'>; keyId: string; endpoint: string; keyVersion?: number; algorithm?: string; region?: string; message: Buffer; signature: Buffer }): Promise<boolean>;
}
export class KeyProviderUnavailable extends Error {}
export async function signWithProvider(
  cfg: KeyProviderSettings, purpose: string, message: Buffer,
  deps: { localSign: (message: Buffer) => Buffer; external?: ExternalSigner },
): Promise<{ signature: Buffer; provider: KeyProviderKind; key_version: number | null }> {
  const choice = cfg.by_purpose[purpose];
  const provider = choice?.provider ?? 'local';
  if (!cfg.imposed || provider === 'local') {
    if (cfg.imposed && provider === 'local') throw new KeyProviderUnavailable(`A key provider is imposed but purpose ${purpose} is set to local.`);
    return { signature: deps.localSign(message), provider: 'local', key_version: choice?.key_version ?? null };
  }
  if (!choice?.key_id || !choice?.endpoint) throw new KeyProviderUnavailable(`Key provider for ${purpose} needs key_id and endpoint.`);
  if (!deps.external) throw new KeyProviderUnavailable(`Key provider ${provider} for ${purpose} is not connected; signing stops.`);
  try {
    const signature = await deps.external.sign({ provider, keyId: choice.key_id, endpoint: choice.endpoint, keyVersion: choice.key_version, algorithm: choice.algorithm, region: choice.region, message });
    return { signature, provider, key_version: choice.key_version ?? null };
  } catch {
    throw new KeyProviderUnavailable(`Key provider ${provider} for ${purpose} failed; signing stops without local fallback.`);
  }
}

/**
 * Verify a signature for one purpose. An externally configured purpose always
 * verifies inside the provider (even after the imposed switch is turned off,
 * so artefacts issued while it was imposed keep verifying through the
 * rotation overlap); a missing provider, key id, endpoint or verify door is
 * fail-closed and never falls back to a local check that cannot match.
 */
export async function verifyWithProvider(
  cfg: KeyProviderSettings, purpose: string, message: Buffer, signature: Buffer,
  deps: { localVerify: (message: Buffer, signature: Buffer) => boolean; external?: ExternalSigner; keyVersion?: number },
): Promise<{ valid: boolean; provider: KeyProviderKind; key_version: number | null }> {
  const choice = cfg.by_purpose[purpose];
  const provider = choice?.provider ?? 'local';
  if (provider === 'local') {
    if (cfg.imposed) throw new KeyProviderUnavailable(`A key provider is imposed but purpose ${purpose} is set to local.`);
    return { valid: deps.localVerify(message, signature), provider: 'local', key_version: choice?.key_version ?? null };
  }
  if (!choice?.key_id || !choice?.endpoint) throw new KeyProviderUnavailable(`Key provider for ${purpose} needs key_id and endpoint.`);
  if (!deps.external?.verify) throw new KeyProviderUnavailable(`Key provider ${provider} for ${purpose} is not connected; verification stops.`);
  const keyVersion = deps.keyVersion ?? choice.key_version;
  try {
    const valid = await deps.external.verify({ provider, keyId: choice.key_id, endpoint: choice.endpoint, keyVersion, algorithm: choice.algorithm, region: choice.region, message, signature });
    return { valid: valid === true, provider, key_version: keyVersion ?? null };
  } catch {
    throw new KeyProviderUnavailable(`Key provider ${provider} for ${purpose} failed; verification stops without local fallback.`);
  }
}

/**
 * The production external signer: the admin-entered endpoint is resolved once through the
 * platform SSRF guard and the request connects only to those validated public addresses
 * (resolveWebhookUrl + requestPinnedHttpsBody from integrations/pinned-https, injected
 * here so this module stays pure). Redirects are never followed, a private/metadata address
 * is refused before any secret is sent, and a provider that cannot answer fails closed.
 */
export interface PinnedTransport {
  resolve(raw: string): Promise<{ target: unknown } | { error: string }>;
  request(target: unknown, opts: { method: string; headers: Record<string, string>; body: string; timeoutMs: number; maxResponseBytes: number }): Promise<{ status: number; body: Buffer }>;
}
export function pinnedExternalSigner(transport: PinnedTransport, secret?: string | null): ExternalSigner {
  // One bounded retry on a transient transport failure or 502/503/504 only:
  // signing the same message again is idempotent (no provider state is
  // created by the contract), while an SSRF refusal, a 4xx answer or a
  // malformed signature is never retried and stays fail-closed.
  async function call(endpoint: string, payload: Record<string, unknown>): Promise<{ status: number; body: Buffer }> {
    const resolved = await transport.resolve(endpoint);
    if ('error' in resolved) throw new KeyProviderUnavailable('Key provider endpoint refused by the outbound guard.');
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await transport.request(resolved.target, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
          body: JSON.stringify(payload),
          timeoutMs: 15000,
          maxResponseBytes: 65536,
        });
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) continue;
        return res;
      } catch (e) {
        lastError = e;
        if (attempt === 1) throw e;
      }
    }
    throw lastError instanceof Error ? lastError : new KeyProviderUnavailable('Key provider is unreachable.');
  }
  const parse = (res: { body: Buffer }): Record<string, unknown> | null => {
    try {
      const v = JSON.parse(res.body.toString('utf8')) as unknown;
      return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
    } catch { return null; }
  };
  return {
    async sign({ provider, keyId, endpoint, keyVersion, message }) {
      const res = await call(endpoint, { action: 'sign', provider, key_id: keyId,
        ...(keyVersion ? { key_version: keyVersion } : {}), message_b64: message.toString('base64') });
      if (res.status < 200 || res.status >= 300) throw new KeyProviderUnavailable(`Key provider answered ${res.status}.`);
      const body = parse(res);
      if (!body || typeof body.signature_b64 !== 'string'
          || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.signature_b64) || body.signature_b64.length % 4 !== 0) {
        throw new KeyProviderUnavailable('Key provider answered without a valid signature.');
      }
      const signature = Buffer.from(body.signature_b64, 'base64');
      if (signature.length === 0) throw new KeyProviderUnavailable('Key provider answered without a valid signature.');
      return signature;
    },
    async verify({ provider, keyId, endpoint, keyVersion, message, signature }) {
      const res = await call(endpoint, { action: 'verify', provider, key_id: keyId,
        ...(keyVersion ? { key_version: keyVersion } : {}),
        message_b64: message.toString('base64'), signature_b64: signature.toString('base64') });
      if (res.status < 200 || res.status >= 300) throw new KeyProviderUnavailable(`Key provider answered ${res.status}.`);
      const body = parse(res);
      if (!body || typeof body.valid !== 'boolean') {
        throw new KeyProviderUnavailable('Key provider answered without a valid verdict.');
      }
      return body.valid;
    },
  };
}
