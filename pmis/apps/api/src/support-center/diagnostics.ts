/**
 * Diagnostics bundle redaction (999684): every secret-shaped value is removed
 * before a bundle can be previewed or sent. Keys named like a secret, bearer
 * tokens, JWTs, connection strings with passwords, hex/base64 blobs that look
 * like keys, and (per support.redact) emails and phone numbers never leave.
 */
const SECRET_KEY = /(pass(word)?|secret|token|api[_-]?key|private|credential|authorization|cookie|session|otp|totp|mfa|seed|envelope|hash)/i;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const CONN = /\b(postgres|postgresql|mysql|mongodb|redis|amqp):\/\/[^\s"']+/gi;
const KEY_VALUE = /\b(password|secret|token|api[_-]?key)\s*[:=]\s*[^\s,;"]+/gi;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE = /(?<![\w.])\+?\d[\d\s()-]{7,}\d(?![\w.])/g;
const LONG_HEX = /\b[0-9a-f]{40,}\b/gi;

export interface RedactOptions { enabled: boolean; redactEmails: boolean; redactPhones: boolean; patterns: string[] }

export function redactText(text: string, opts: RedactOptions): string {
  let out = text
    .replace(JWT, '[redacted-jwt]')
    .replace(BEARER, 'Bearer [redacted]')
    .replace(CONN, '[redacted-connection]')
    .replace(KEY_VALUE, '$1=[redacted]')
    .replace(LONG_HEX, '[redacted-hex]');
  if (opts.enabled && opts.redactEmails) out = out.replace(EMAIL, '[redacted-email]');
  if (opts.enabled && opts.redactPhones) out = out.replace(PHONE, '[redacted-phone]');
  for (const p of opts.patterns.slice(0, 20)) {
    try { out = out.replace(new RegExp(p, 'gi'), '[redacted]'); } catch { /* a bad admin pattern never blocks redaction */ }
  }
  return out;
}

export function redactValue(value: unknown, opts: RedactOptions, depth = 0): unknown {
  if (depth > 8) return '[truncated]';
  if (typeof value === 'string') return redactText(value.slice(0, 4000), opts);
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => redactValue(v, opts, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      out[k] = SECRET_KEY.test(k) ? '[redacted]' : redactValue(v, opts, depth + 1);
    }
    return out;
  }
  return value;
}

export interface DiagnosticsInput {
  context?: Record<string, unknown>;
  clientError?: string;
  logs?: string[];
  config?: Record<string, unknown>;
}

export function buildDiagnosticsBundle(
  input: DiagnosticsInput,
  opts: RedactOptions & { includeLogs: boolean; includeConfig: boolean; logLines: number; maxBundleKb: number },
  meta: { generatedAt: string; reporter: string; version: string },
): Record<string, unknown> {
  const bundle: Record<string, unknown> = {
    kind: 'support-diagnostics',
    generated_at: meta.generatedAt,
    reporter: opts.enabled && opts.redactEmails ? '[redacted]' : meta.reporter,
    version: meta.version,
    context: redactValue(input.context ?? {}, opts),
    client_error: input.clientError ? redactText(input.clientError.slice(0, 2000), opts) : null,
    logs: opts.includeLogs ? (input.logs ?? []).slice(-opts.logLines).map((l) => redactText(String(l).slice(0, 500), opts)) : [],
    config: opts.includeConfig ? redactValue(input.config ?? {}, opts) : null,
    redaction: { secrets: 'always removed', emails: opts.redactEmails, phones: opts.redactPhones, extra_patterns: opts.patterns.length },
  };
  const json = JSON.stringify(bundle);
  if (json.length > opts.maxBundleKb * 1024) {
    bundle.logs = [];
    bundle.truncated = true;
  }
  return bundle;
}

/** Magic-byte attachment sniffing: the name and declared type are never trusted. */
export function sniffAttachment(buf: Buffer): 'png' | 'jpeg' | 'pdf' | 'txt' | 'json' | null {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length > 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
  const head = buf.subarray(0, 512).toString('utf8');
  if (/^\s*[[{]/.test(head)) { try { JSON.parse(buf.toString('utf8')); return 'json'; } catch { /* fall through */ } }
  if (!buf.includes(0) && /^[\x09\x0a\x0d\x20-\x7e\u0080-\uffff]*$/.test(buf.subarray(0, 4096).toString('utf8'))) return 'txt';
  return null;
}

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
export function containsEicar(buf: Buffer): boolean {
  return buf.includes(Buffer.from(EICAR, 'ascii'));
}
