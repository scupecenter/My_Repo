import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Connector package completion contract (packages 6 Custom / 9 Webhooks):
 * the shared pure rules these two connectors satisfy: unified catalogue
 * entry (ar/en, OFF by default), sealed secret fields only (never env),
 * Test Connection fingerprint proof before activation, full-delete
 * lifecycle in the outbound service, inbound field mapping, and report /
 * mobile status rows. Retry/DLQ/dedupe live on the one
 * automation_event_outbox, SSRF pinning in pinned-https / net-guard, and
 * logs never carry payloads or secrets. No secret material is
 * ever returned: a proof is an HMAC keyed with the sealing key over the
 * exact tested configuration + secret envelope, with a short expiry.
 */
interface ConnectorPackageEntry {
  key: string; packageNo: number; labelEn: string; labelAr: string;
  /** Central catalogue (package 1): Settings tab 2 messaging_notifications. */
  catalogId: string; tab: 2; tabKey: 'messaging_notifications';
  tabLabelEn: 'Messaging & notifications'; tabLabelAr: 'المراسلة والإشعارات';
  direction: 'inbound_outbound';
  fieldMap: { source: string; target: string; required?: boolean; fk_entity?: string }[];
  conflictPolicy: 'manual' | 'external_wins' | 'local_wins' | 'newest_wins';
  defaultEnabled: false; secretFields: string[]; nativeFeatures: string[];
  pagination: 'none';
}
const TAB2 = { tab: 2, tabKey: 'messaging_notifications', tabLabelEn: 'Messaging & notifications',
  tabLabelAr: 'المراسلة والإشعارات', direction: 'inbound_outbound', conflictPolicy: 'manual' } as const;
const CONNECTOR_PACKAGES: ConnectorPackageEntry[] = [
  { key: 'custom', catalogId: 'custom-channel', ...TAB2,
    fieldMap: [{ source: 'id', target: 'external_id', required: true }, { source: 'destination_id', target: 'destination_id', fk_entity: 'outbound_destination' }], packageNo: 6, labelEn: 'Custom channel', labelAr: 'قناة مخصصة', defaultEnabled: false,
    secretFields: ['secret'],
    nativeFeatures: ['admin_definition', 'hmac_sha256', 'bearer', 'basic', 'api_key_header', 'payload_template'],
    pagination: 'none' },
  { key: 'webhooks', catalogId: 'webhooks', ...TAB2,
    fieldMap: [{ source: 'id', target: 'external_id', required: true }, { source: 'destination_id', target: 'destination_id', fk_entity: 'outbound_destination' }], packageNo: 9, labelEn: 'Webhooks', labelAr: 'خطافات الويب', defaultEnabled: false,
    secretFields: ['secret'],
    nativeFeatures: ['signed_delivery', 'record_events', 'replay_dedupe', 'requeue'],
    pagination: 'none' },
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

/** Report Center / export rows (no secret material): one row per package. */
export function connectorReportRows(states: Record<string, { enabled: boolean; deadLetters?: number }>): Json[] {
  return CONNECTOR_PACKAGES.map((p) => ({
    package_no: p.packageNo, key: p.key, catalog_id: p.catalogId, tab: p.tab, tab_key: p.tabKey, label_en: p.labelEn, label_ar: p.labelAr,
    enabled: states[p.key]?.enabled === true, default_enabled: false,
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
interface InboundFieldMapEntry { source: string; target: string; required?: boolean;
  transform?: 'trim' | 'lower' | 'upper' | 'number' | 'boolean' | 'iso_date';
  fk_entity?: string; default_value?: unknown }
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
function inboundGetPath(row: Record<string, unknown>, path: string): unknown {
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
