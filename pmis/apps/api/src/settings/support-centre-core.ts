import { createHash, createHmac } from 'node:crypto';

/**
 * Support Centre core (items 124-129, migration 9704): diagnostics redaction,
 * attachment validation and webhook signing. Pure functions, unit-tested;
 * the service wires them to settings, ClamAV, mail and the database doors.
 */

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
  [/\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|webhook[_-]?secret|authorization|cookie|session[_-]?id|totp|otp|pin)\b\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1=[redacted]'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted private key]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted jwt]'],
  [/\b(?:postgres(?:ql)?|mysql|mongodb|redis|amqp):\/\/[^\s"']+/gi, '[redacted connection string]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[redacted email]'],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[redacted ip]'],
];

export function redactText(text: string, extraPatterns: string[] = []): string {
  let out = String(text);
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep);
  for (const p of extraPatterns) {
    try { out = out.replace(new RegExp(p, 'gi'), '[redacted]'); } catch { /* a bad admin pattern never blocks a ticket */ }
  }
  return out;
}

const SECRET_KEY = /(password|passwd|pwd|secret|token|api[_-]?key|private|authorization|cookie|session|totp|otp|credential|dsn|connection)/i;

/** Deep-redact a diagnostics object: secret-named keys are dropped to [redacted], strings are scrubbed. */
export function redactDiagnostics(value: unknown, extraPatterns: string[] = [], depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (typeof value === 'string') return redactText(value, extraPatterns).slice(0, 4000);
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => redactDiagnostics(v, extraPatterns, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      out[k] = SECRET_KEY.test(k) ? '[redacted]' : redactDiagnostics(v, extraPatterns, depth + 1);
    }
    return out;
  }
  return value;
}

export const TICKET_CATEGORIES = ['incident', 'question', 'access', 'data', 'performance', 'integration', 'other'] as const;
export const TICKET_PRIORITIES = ['P1', 'P2', 'P3', 'P4'] as const;
export const TICKET_STATES = ['draft', 'sent', 'acknowledged', 'in_progress', 'resolved', 'closed'] as const;
export const DELIVERY_MODES = ['email', 'webhook', 'airgapped_file', 'multi'] as const;

export const ATTACHMENT_TYPES: Record<string, string[]> = {
  'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/gif': ['.gif'], 'image/webp': ['.webp'],
  'application/pdf': ['.pdf'], 'text/plain': ['.txt', '.log'], 'text/csv': ['.csv'],
  'application/json': ['.json'], 'application/zip': ['.zip'],
};

export function validateAttachment(name: string, contentType: string, sizeBytes: number, maxMb: number): void {
  const exts = ATTACHMENT_TYPES[contentType];
  if (!exts) throw new Error(`attachment type ${contentType} is not allowed`);
  const lower = name.toLowerCase();
  if (!exts.some((e) => lower.endsWith(e))) throw new Error('attachment extension does not match its content type');
  if (/[/\\]/.test(name) || name.includes('..')) throw new Error('attachment name is not a plain file name');
  if (sizeBytes <= 0) throw new Error('attachment is empty');
  if (sizeBytes > maxMb * 1024 * 1024) throw new Error(`attachment exceeds the ${maxMb} MB limit (support.max_attachment_mb)`);
}

export function sha256Hex(buf: Buffer): string { return createHash('sha256').update(buf).digest('hex'); }

/** HMAC-SHA256 webhook signature header value: sha256=<hex> over the exact body bytes. */
export function webhookSignature(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`;
}

/** SSRF guard for the admin-configured webhook: https only, no loopback/private literal hosts. */
export function assertWebhookUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'https:') throw new Error('support.webhook_url must be https');
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host === '::1') throw new Error('support.webhook_url must not point at a local host');
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) {
      throw new Error('support.webhook_url must not point at a private address');
    }
  }
  return url;
}
