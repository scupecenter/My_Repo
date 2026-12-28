/**
 * SET-05 strict redaction (Master decision 806): zero secret leakage into
 * audit rows, logs, errors or API responses. Any value under a
 * secret-shaped key, and any string that looks like key material
 * (PEM blocks, vault ciphertexts, bearer tokens, long base64/hex keys),
 * is replaced by a fixed mask. Metadata (name, status, kek_version,
 * last rotation) is not secret-shaped and passes through untouched, so
 * the health screen can show exactly that and nothing more.
 */
export const REDACTED = '[redacted]';

const SECRET_KEY = /(secret|password|passphrase|token|credential|private|pem|api[_-]?key|access[_-]?key|signing[_-]?key|kek|dek|wrapped|salt|hash|authorization|cookie)/i;
const SAFE_KEY = /^(kek_version|key_id|key_version|name|status|provider|kind|last_rotation|rotated_at|affected_count|keys_to_rotate|present|mode_ok|versions|detail|fingerprint)$/;

const SECRET_VALUE = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bvault:v\d+:[A-Za-z0-9+/=]+/g,
  /\bv3:[A-Za-z0-9_-]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g,
  /\b[0-9a-fA-F]{64}\b/g,
];

export function redactString(value: string): string {
  let out = value;
  for (const pattern of SECRET_VALUE) out = out.replace(pattern, REDACTED);
  return out;
}

/** Deep-redact any JSON-shaped value; cycles and depth are bounded. */
export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 12) return REDACTED;
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = !SAFE_KEY.test(key) && SECRET_KEY.test(key) && v !== null && v !== undefined && v !== ''
        ? REDACTED
        : redactSecrets(v, depth + 1);
    }
    return out;
  }
  return value;
}

/** Error text safe for logs/API: message only, secret-shaped parts masked. */
export function redactError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactString(message).slice(0, 500);
}
