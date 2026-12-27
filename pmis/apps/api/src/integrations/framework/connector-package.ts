import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Connector package completion contract (packages 2-6, 9, 51): the shared
 * pure rules every messaging/meeting/webhook connector must satisfy.
 * 1 unified catalogue entry (ar/en, OFF by default), 2 sealed secret fields
 * only (never env), 3 Test Connection fingerprint proof before activation,
 * 4 full-delete lifecycle, 5 native pagination followed inbound, 6 pinned
 * SSRF-safe hosts, retry/DLQ/dedupe/log redaction. No secret material is
 * ever returned: a proof is an HMAC keyed with the sealing key over the
 * exact tested configuration + secret envelope, with a short expiry.
 */
export interface ConnectorPackageEntry {
  key: string; packageNo: number; labelEn: string; labelAr: string;
  /** Central catalogue (package 1): Settings tab 2 messaging_notifications. */
  catalogId: string; tab: 2; tabKey: 'messaging_notifications';
  tabLabelEn: 'Messaging & notifications'; tabLabelAr: 'المراسلة والإشعارات';
  direction: 'inbound_outbound';
  fieldMap: { source: string; target: string; required?: boolean; fk_entity?: string }[];
  conflictPolicy: 'manual' | 'external_wins' | 'local_wins' | 'newest_wins';
  defaultEnabled: false; secretFields: string[]; nativeFeatures: string[];
  pagination: 'cursor' | 'next_page_token' | 'nextPageToken' | 'nextLink' | 'none';
  hosts: string[];
}
const TAB2 = { tab: 2, tabKey: 'messaging_notifications', tabLabelEn: 'Messaging & notifications',
  tabLabelAr: 'المراسلة والإشعارات', direction: 'inbound_outbound', conflictPolicy: 'manual' } as const;
export const CONNECTOR_PACKAGES: ConnectorPackageEntry[] = [
  { key: 'teams', catalogId: 'microsoft-teams', ...TAB2,
    fieldMap: [{ source: 'id', target: 'external_id', required: true }, { source: 'destination_id', target: 'destination_id', fk_entity: 'outbound_destination' }], packageNo: 2, labelEn: 'Microsoft Teams', labelAr: 'مايكروسوفت تيمز', defaultEnabled: false,
    secretFields: ['webhook_url', 'security_token', 'client_secret'],
    nativeFeatures: ['channel_message', 'online_meeting', 'recording', 'transcript', 'attendance', 'subscriptions'],
    pagination: 'nextLink', hosts: ['graph.microsoft.com', 'graph.microsoft.us', 'microsoftgraph.chinacloudapi.cn', 'login.microsoftonline.com'] },
  { key: 'zoom', catalogId: 'zoom', ...TAB2,
    fieldMap: [{ source: 'id', target: 'external_id', required: true }, { source: 'destination_id', target: 'destination_id', fk_entity: 'outbound_destination' }], packageNo: 3, labelEn: 'Zoom', labelAr: 'زووم', defaultEnabled: false,
    secretFields: ['client_secret', 'webhook_secret_token'],
    nativeFeatures: ['meeting_create', 'meeting_cancel', 'invites', 'recording', 'transcript', 'attendance', 'webhook'],
    pagination: 'next_page_token', hosts: ['api.zoom.us', 'zoom.us'] },
  { key: 'google_meet', catalogId: 'google-meet', ...TAB2,
    fieldMap: [{ source: 'id', target: 'external_id', required: true }, { source: 'destination_id', target: 'destination_id', fk_entity: 'outbound_destination' }], packageNo: 4, labelEn: 'Google Meet', labelAr: 'جوجل ميت', defaultEnabled: false,
    secretFields: ['client_secret', 'refresh_token'],
    nativeFeatures: ['conference_create', 'conference_update', 'conference_cancel', 'import', 'attendance'],
    pagination: 'nextPageToken', hosts: ['www.googleapis.com', 'oauth2.googleapis.com', 'meet.googleapis.com'] },
  { key: 'slack', catalogId: 'slack', ...TAB2,
    fieldMap: [{ source: 'id', target: 'external_id', required: true }, { source: 'destination_id', target: 'destination_id', fk_entity: 'outbound_destination' }], packageNo: 5, labelEn: 'Slack', labelAr: 'سلاك', defaultEnabled: false,
    secretFields: ['webhook_url', 'bot_token', 'signing_secret', 'client_secret'],
    nativeFeatures: ['chat_postMessage', 'conversations_list', 'events', 'interactions', 'commands', 'unfurl', 'oauth'],
    pagination: 'cursor', hosts: ['slack.com', 'hooks.slack.com'] },
  { key: 'custom', catalogId: 'custom-channel', ...TAB2,
    fieldMap: [{ source: 'id', target: 'external_id', required: true }, { source: 'destination_id', target: 'destination_id', fk_entity: 'outbound_destination' }], packageNo: 6, labelEn: 'Custom channel', labelAr: 'قناة مخصصة', defaultEnabled: false,
    secretFields: ['secret'],
    nativeFeatures: ['admin_definition', 'hmac_sha256', 'bearer', 'basic', 'api_key_header', 'payload_template'],
    pagination: 'none', hosts: [] },
  { key: 'webhooks', catalogId: 'webhooks', ...TAB2,
    fieldMap: [{ source: 'id', target: 'external_id', required: true }, { source: 'destination_id', target: 'destination_id', fk_entity: 'outbound_destination' }], packageNo: 9, labelEn: 'Webhooks', labelAr: 'خطافات الويب', defaultEnabled: false,
    secretFields: ['secret'],
    nativeFeatures: ['signed_delivery', 'record_events', 'replay_dedupe', 'requeue'],
    pagination: 'none', hosts: [] },
  { key: 'extra_messaging', catalogId: 'extra-messaging', ...TAB2,
    fieldMap: [{ source: 'id', target: 'external_id', required: true }, { source: 'destination_id', target: 'destination_id', fk_entity: 'outbound_destination' }], packageNo: 51, labelEn: 'Extra messaging channels', labelAr: 'قنوات مراسلة إضافية', defaultEnabled: false,
    secretFields: ['secret'],
    nativeFeatures: ['whatsapp_template', 'telegram_sendMessage', 'sms_twilio_vonage', 'chat_any_event_kind'],
    pagination: 'none', hosts: ['graph.facebook.com', 'api.telegram.org'] },
];
export const connectorPackage = (key: string): ConnectorPackageEntry | null =>
  CONNECTOR_PACKAGES.find((p) => p.key === key) ?? null;

type Json = Record<string, unknown>;
const canonical = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Json;
  return `{${Object.keys(o).filter((k) => !k.startsWith('_') && o[k] !== undefined).sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
};
export const ACTIVATION_PROOF_TTL_MS = 10 * 60 * 1000;
const proofMac = (key: Buffer, kind: string, config: Json, secret: string, exp: number): string =>
  createHmac('sha256', key).update(['connector-activation-proof-v1', kind, canonical(config), secret, String(exp)].join('\n')).digest('hex');
export function activationProof(key: Buffer, kind: string, config: Json, secret: string, exp: number): Json {
  return { v: 1, exp, mac: proofMac(key, kind, config, secret, exp) };
}
export function activationProofValid(key: Buffer, proof: unknown, kind: string, config: Json, secret: string, now = Date.now()): boolean {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return false;
  const { v, exp, mac } = proof as { v?: unknown; exp?: unknown; mac?: unknown };
  if (v !== 1 || typeof exp !== 'number' || !Number.isFinite(exp) || typeof mac !== 'string') return false;
  if (exp <= now || exp - now > ACTIVATION_PROOF_TTL_MS + 5 * 60 * 1000) return false;
  const expected = Buffer.from(proofMac(key, kind, config, secret, exp), 'hex');
  const given = Buffer.from(mac, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
/** Short non-secret fingerprint shown to the admin/log (never the proof). */
export const proofFingerprint = (proof: Json): string =>
  createHash('sha256').update(String(proof.mac ?? '')).digest('hex').slice(0, 16);

/** Follow native pagination inbound: cursor/next token/nextLink, deduped by
 *  id, loop-safe and page-capped; a repeated cursor stops instead of spinning. */
export async function collectPages<T extends Json>(
  fetchPage: (cursor: string | null) => Promise<{ items: T[]; next: string | null }>,
  idOf: (item: T) => string, maxPages = 50,
): Promise<{ items: T[]; pages: number; truncated: boolean }> {
  const seen = new Set<string>(); const items: T[] = []; const cursors = new Set<string>();
  let cursor: string | null = null; let pages = 0;
  while (pages < maxPages) {
    const page = await fetchPage(cursor); pages += 1;
    for (const item of page.items) { const id = idOf(item); if (!seen.has(id)) { seen.add(id); items.push(item); } }
    if (!page.next) return { items, pages, truncated: false };
    if (cursors.has(page.next)) return { items, pages, truncated: true };
    cursors.add(page.next); cursor = page.next;
  }
  return { items, pages, truncated: true };
}
export const nextCursorOf = (style: ConnectorPackageEntry['pagination'], body: Json): string | null => {
  const s = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  if (style === 'cursor') return s((body.response_metadata as Json | undefined)?.next_cursor);
  if (style === 'next_page_token') return s(body.next_page_token);
  if (style === 'nextPageToken') return s(body.nextPageToken);
  if (style === 'nextLink') return s(body['@odata.nextLink']);
  return null;
};

/** Retry/DLQ: 429/503/5xx retry with capped Retry-After/backoff; other 4xx
 *  are permanent; after maxAttempts the delivery is dead-lettered (logged). */
export function retryDecision(input: { http: number | null; attempt: number; maxAttempts?: number; retryAfterSeconds?: number | null }):
  { action: 'retry' | 'dead_letter' | 'permanent'; delaySeconds: number } {
  const max = input.maxAttempts ?? 5;
  const retryable = input.http === null || input.http === 429 || input.http === 503 || (input.http >= 500 && input.http < 600);
  if (!retryable) return { action: 'permanent', delaySeconds: 0 };
  if (input.attempt >= max) return { action: 'dead_letter', delaySeconds: 0 };
  const backoff = Math.min(3600, 30 * 2 ** Math.max(0, input.attempt - 1));
  const delay = input.retryAfterSeconds != null ? Math.min(3600, Math.max(1, input.retryAfterSeconds)) : backoff;
  return { action: 'retry', delaySeconds: delay };
}
export const dedupeKey = (kind: string, raw: Buffer | string): string =>
  createHash('sha256').update(kind).update('\n').update(raw).digest('hex');
/** Log-safe copy: secret-bearing keys are dropped at every depth. */
export function redactForLog(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redactForLog);
  if (!v || typeof v !== 'object') return v;
  const out: Json = {};
  for (const [k, val] of Object.entries(v as Json)) {
    if (/secret|token|password|authorization|webhook_url|api_key/i.test(k)) continue;
    out[k] = redactForLog(val);
  }
  return out;
}
/** Literal SSRF screen before the pinned-address transport: https only, no
 *  embedded credentials, no localhost/private literal/.local/.internal host. */
export function literalHostRefused(raw: string): string | null {
  let u: URL; try { u = new URL(raw); } catch { return 'not a URL'; }
  if (u.protocol !== 'https:') return 'https only';
  if (u.username || u.password) return 'embedded credentials refused';
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return 'internal host refused';
  if (/^(10\.|127\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    || h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return 'private address refused';
  return null;
}

/** Report Center / export rows (no secret material): one row per package. */
export function connectorReportRows(states: Record<string, { enabled: boolean; lastTestOk?: boolean | null; deadLetters?: number }>): Json[] {
  return CONNECTOR_PACKAGES.map((p) => ({
    package_no: p.packageNo, key: p.key, catalog_id: p.catalogId, tab: p.tab, tab_key: p.tabKey, label_en: p.labelEn, label_ar: p.labelAr,
    enabled: states[p.key]?.enabled === true, default_enabled: false,
    last_test_ok: states[p.key]?.lastTestOk ?? null,
    dead_letters: states[p.key]?.deadLetters ?? 0,
    pagination: p.pagination, native_features: p.nativeFeatures.join(','),
  }));
}
/** Mobile surface: status only, ar/en labels, never a secret or proof. */
export function connectorMobileStatus(states: Record<string, { enabled: boolean }>, lang: 'ar' | 'en'): Json[] {
  return CONNECTOR_PACKAGES.map((p) => ({
    key: p.key, catalog_id: p.catalogId, tab: p.tab, label: lang === 'ar' ? p.labelAr : p.labelEn,
    enabled: states[p.key]?.enabled === true,
  }));
}

/** Inbound application (point 6): admin custom field map (dot-path source ->
 * target, transform/default/FK entity), FK resolution external->local (a raw
 * external id is never written into a local FK; unresolved required rejects,
 * optional maps to null with a warning) and conflict policy manual /
 * external_wins / local_wins / newest_wins (tie or missing stamp = manual). */
export type InboundConflictPolicy = 'manual' | 'external_wins' | 'local_wins' | 'newest_wins';
export interface InboundFieldMapEntry { source: string; target: string; required?: boolean;
  transform?: 'trim' | 'lower' | 'upper' | 'number' | 'boolean' | 'iso_date';
  fk_entity?: string; default_value?: unknown }
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
export function inboundGetPath(row: Record<string, unknown>, path: string): unknown {
  let cur: unknown = row;
  for (const part of path.split('.')) {
    if (FORBIDDEN.has(part) || cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
function transformValue(t: InboundFieldMapEntry['transform'], v: unknown): unknown {
  if (v === undefined || v === null || !t) return v;
  if (t === 'trim') return typeof v === 'string' ? v.trim() : v;
  if (t === 'lower') return typeof v === 'string' ? v.trim().toLowerCase() : v;
  if (t === 'upper') return typeof v === 'string' ? v.trim().toUpperCase() : v;
  if (t === 'number') { const n = Number(v); return Number.isFinite(n) ? n : undefined; }
  if (t === 'boolean') return typeof v === 'boolean' ? v : v === 'true' || v === 1 ? true : v === 'false' || v === 0 ? false : undefined;
  const d = new Date(String(v)); return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
export function mapInboundRow(fieldMap: readonly InboundFieldMapEntry[], row: Record<string, unknown>,
  resolveFk: (entity: string, externalId: string) => string | null):
  { mapped: Record<string, unknown>; warnings: string[]; error?: string } {
  const entries = new Map<string, unknown>(); const warnings: string[] = [];
  for (const e of fieldMap) {
    if (e.target.split('.').some((x) => FORBIDDEN.has(x))) return { mapped: {}, warnings, error: `field map target "${e.target}" is not allowed` };
    let value = transformValue(e.transform, inboundGetPath(row, e.source));
    if (value === undefined || value === null || value === '') {
      if (e.default_value !== undefined) value = e.default_value;
      else if (e.required) return { mapped: {}, warnings, error: `required source field "${e.source}" is missing` };
      else continue;
    }
    if (e.fk_entity) {
      const localId = resolveFk(e.fk_entity, String(value));
      if (!localId) {
        if (e.required) return { mapped: {}, warnings, error: `unresolved ${e.fk_entity} reference "${String(value)}"` };
        warnings.push(`unresolved ${e.fk_entity} reference "${String(value)}" mapped to null`);
        entries.set(e.target, null); continue;
      }
      value = localId;
    }
    entries.set(e.target, value);
  }
  return { mapped: Object.fromEntries(entries), warnings };
}
export function inboundConflictDecision(policy: InboundConflictPolicy,
  input: { local?: Record<string, unknown> | null; provider_updated_at?: string | null; local_updated_at?: string | null },
  mapped: Record<string, unknown>): 'applied' | 'conflict' | 'skipped' {
  if (!input.local) return 'applied';
  const differs = Object.entries(mapped).some(([k, v]) => JSON.stringify(input.local?.[k] ?? null) !== JSON.stringify(v ?? null));
  if (!differs) return 'skipped';
  if (policy === 'external_wins') return 'applied';
  if (policy === 'local_wins') return 'skipped';
  if (policy === 'newest_wins') {
    const pr = input.provider_updated_at ? Date.parse(input.provider_updated_at) : NaN;
    const lo = input.local_updated_at ? Date.parse(input.local_updated_at) : NaN;
    if (Number.isNaN(pr) || Number.isNaN(lo) || pr === lo) return 'conflict';
    return pr > lo ? 'applied' : 'skipped';
  }
  return 'conflict';
}
/** Follow provider pagination to exhaustion; no total/page cap, repeated token fails closed. */
export async function collectInboundPages<T>(fetchPage: (token: string | number | null) =>
  Promise<{ items: T[]; next?: string | number | null; total?: number }>): Promise<{ items: T[]; pages: number }> {
  const items: T[] = []; const seen = new Set<string>();
  let token: string | number | null = null; let pages = 0;
  for (;;) {
    const page = await fetchPage(token); pages += 1; items.push(...page.items);
    const next = page.next ?? null;
    if (next === null || next === '' || page.items.length === 0) break;
    if (page.total !== undefined && items.length >= page.total) break;
    if (seen.has(String(next))) throw new Error(`provider pagination repeated token "${String(next)}"; refusing to loop`);
    seen.add(String(next)); token = next;
  }
  return { items, pages };
}
