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
  // Folded from #4418 diagnostics: long hex blobs (key/hash shaped) and phone
  // numbers never leave in a bundle; dates and versions stay readable.
  [/\b[0-9a-f]{40,}\b/gi, '[redacted hex]'],
  [/(?<![\w.])(?:\+\d{1,3}[\s()-]?)?(?:\(?\d{2,4}\)?[\s-]){2,}\d{3,4}(?![\w.])/g, '[redacted phone]'],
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

/** Magic-byte attachment sniffing: the file name and declared type are never trusted. */
export function sniffAttachment(buf: Buffer): 'png' | 'jpeg' | 'gif' | 'webp' | 'pdf' | 'zip' | 'text' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 6).toString('ascii').startsWith('GIF8')) return 'gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)) return 'zip';
  const sample = buf.subarray(0, 4096);
  if (sample.length && !sample.includes(0) && [...sample].every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b !== 127) || b >= 128)) return 'text';
  return null;
}

const SNIFFED_FOR: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/webp': 'webp',
  'application/pdf': 'pdf', 'application/zip': 'zip',
  'text/plain': 'text', 'text/csv': 'text', 'application/json': 'text',
};

/** Refuse an attachment whose bytes do not match its declared type. */
export function assertAttachmentContent(contentType: string, buf: Buffer): void {
  const expected = SNIFFED_FOR[contentType];
  if (!expected) throw new Error(`attachment type ${contentType} is not allowed`);
  const sniffed = sniffAttachment(buf);
  if (sniffed !== expected) {
    throw new Error(`attachment content (${sniffed ?? 'unknown'}) does not match its declared type ${contentType} (magic-byte check)`);
  }
  if (contentType === 'application/json') {
    try { JSON.parse(buf.toString('utf8')); } catch { throw new Error('attachment declares JSON but does not parse as JSON'); }
  }
}

/**
 * Fail-closed attachment scan verdict (folded from #4418): a support
 * attachment is stored only with a clean ClamAV verdict. No scanner
 * configured, scanner unavailable, or an infected verdict all refuse the
 * upload; 'unscanned' is never stored, whatever SCAN_FAILURE says elsewhere.
 */
export function attachmentScanState(mode: string, verdict: { infected: boolean } | null): 'clean' {
  if (mode !== 'clamd') throw new Error('virus scanning is required but no scanner is configured (MALWARE_SCAN=clamd); the attachment was not stored');
  if (verdict === null) throw new Error('the virus scanner is unavailable; the attachment was not stored (fail closed)');
  if (verdict.infected) throw new Error('the attachment failed the virus scan and was not stored');
  return 'clean';
}

/** Break-glass rights allowlist (folded from #4418): empty allowlist refuses every right. */
export function assertBreakGlassRights(rights: string[], allowed: unknown): void {
  const list = Array.isArray(allowed) ? allowed.filter((r): r is string => typeof r === 'string') : [];
  for (const r of rights) {
    if (!list.includes(r)) throw new Error(`right ${r} is not in the break-glass allowlist (support.break_glass_allowed_rights)`);
  }
}

export interface DeliveryAttachment {
  name: string; content_type: string; size_bytes: number; sha256: string; scan_state: string; content_base64: string;
}

/**
 * The delivered ticket payload (webhook + air-gapped file): attachments travel
 * with their bytes, and a non-clean attachment refuses the whole delivery
 * instead of being silently dropped or sent unscanned.
 */
export function assertDeliverableAttachments(attachments: DeliveryAttachment[]): void {
  for (const a of attachments) {
    if (a.scan_state !== 'clean') throw new Error(`attachment ${a.name} is not virus-scan clean (${a.scan_state}); delivery refused`);
    if (!a.content_base64) throw new Error(`attachment ${a.name} has no content to deliver; delivery refused`);
  }
}

export function ticketDeliveryPayload(ticket: Record<string, unknown>, attachments: DeliveryAttachment[]): Record<string, unknown> {
  assertDeliverableAttachments(attachments);
  return { event: 'support.ticket', ticket: { ...ticket, attachments } };
}

/**
 * Deterministic mail dedup key (no timestamp, no randomness): the same ticket
 * with the same attachment set queues one mail however often delivery is
 * retried; adding an attachment changes the key, so the fuller ticket is
 * delivered again with every attachment.
 */
export function ticketEmailDedupKey(ref: string, attachments: DeliveryAttachment[]): string {
  const digest = createHash('sha256')
    .update(attachments.map((a) => `${a.name}:${a.sha256}`).sort().join('|'))
    .digest('hex').slice(0, 32);
  return `support-ticket:${ref}:${digest}`;
}

/** Mail-engine attachment shape for a delivered ticket (clean-scan bytes only). */
export function ticketMailAttachments(attachments: DeliveryAttachment[]): { name: string; contentType: string; contentBase64: string }[] {
  assertDeliverableAttachments(attachments);
  return attachments.map((a) => ({ name: a.name, contentType: a.content_type, contentBase64: a.content_base64 }));
}

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
/** The EICAR test signature is always refused, scanner or no scanner. */
export function containsEicar(buf: Buffer): boolean {
  return buf.includes(Buffer.from(EICAR, 'ascii'));
}
