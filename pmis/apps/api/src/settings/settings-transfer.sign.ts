import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Settings transfer signature (contract 0.15.2784). An environment that sets SETTINGS_BUNDLE_SIGNING_KEY signs the bundle it exports
 * (HMAC-SHA256 over the canonical JSON of the bundle without its `signature`) and refuses to import a bundle whose signature does not
 * verify with its own key. Both environments must hold the same key; it is a separate secret, never LOG_HMAC_KEY, and never in a bundle.
 */
export type SignatureStatus = 'not_required' | 'valid' | 'invalid' | 'unsigned';

/** JSON with every object's keys sorted, so the same bundle gives the same bytes in every environment. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

/** The bundle without its signature (what is signed and what the database sees). */
export function unsigned(bundle: Record<string, unknown>): Record<string, unknown> {
  const { signature: _s, ...rest } = bundle;
  return rest;
}

export function signBundle(bundle: Record<string, unknown>, key: string): { alg: 'HMAC-SHA256'; value: string } {
  return { alg: 'HMAC-SHA256', value: createHmac('sha256', Buffer.from(key, 'utf8')).update(canonicalJson(unsigned(bundle))).digest('hex') };
}

/** `not_required` when this environment holds no key; otherwise `unsigned`, `invalid` or `valid`. */
export function checkSignature(bundle: Record<string, unknown>, key: string | undefined): SignatureStatus {
  if (!key) return 'not_required';
  const s = bundle.signature as { alg?: unknown; value?: unknown } | undefined;
  if (!s || typeof s !== 'object') return 'unsigned';
  if (s.alg !== 'HMAC-SHA256' || typeof s.value !== 'string' || !/^[0-9a-f]{64}$/.test(s.value)) return 'invalid';
  const want = Buffer.from(signBundle(bundle, key).value, 'hex');
  const got = Buffer.from(s.value, 'hex');
  return got.length === want.length && timingSafeEqual(got, want) ? 'valid' : 'invalid';
}
