/**
 * Packages 10/57 inbound + catalogue completion: central catalogue tab 3
 * (identity_security) entries for SSO (OIDC/SAML/LDAP/Entra/Passkeys) and
 * RADIUS/TACACS+, admin custom field mapping with FK resolution, conflict
 * policies, pagination to exhaustion (no cap), and retry/DLQ decisions for
 * the one automation_event_outbox. Pure functions; no secret material.
 */
export const SSO_CATALOG = [
  { key: 'sso', catalogId: 'sso', packageNo: 10, tab: 3, tabKey: 'identity_security',
    tabLabelEn: 'Identity & security', tabLabelAr: 'الهوية والأمن',
    labelEn: 'SSO (OIDC / SAML / LDAP / Entra / Passkeys)', labelAr: 'الدخول الموحد',
    defaultEnabled: false, secretFields: ['client_secret', 'ldap_bind_password'],
    nativeFeatures: ['oidc_userinfo', 'oidc_refresh', 'oidc_backchannel_logout', 'saml_slo',
      'ldap_paged_results', 'passkeys_webauthn', 'entra_preset'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'sub', target: 'external_id', required: true },
      { source: 'email', target: 'email', required: true },
      { source: 'groups', target: 'group_id', fk_entity: 'group' }] },
  { key: 'radius', catalogId: 'radius', packageNo: 57, tab: 3, tabKey: 'identity_security',
    tabLabelEn: 'Identity & security', tabLabelAr: 'الهوية والأمن',
    labelEn: 'RADIUS', labelAr: 'راديوس', defaultEnabled: false,
    secretFields: ['shared_secret'], nativeFeatures: ['access_request', 'response_authenticator'],
    direction: 'inbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'User-Name', target: 'external_id', required: true }] },
  { key: 'tacacs', catalogId: 'tacacs', packageNo: 57, tab: 3, tabKey: 'identity_security',
    tabLabelEn: 'Identity & security', tabLabelAr: 'الهوية والأمن',
    labelEn: 'TACACS+', labelAr: 'تاكاكس', defaultEnabled: false,
    secretFields: ['shared_secret'], nativeFeatures: ['authen_start', 'reply_deobfuscation'],
    direction: 'inbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'user', target: 'external_id', required: true }] },
] as const;

export type SsoConflictPolicy = 'manual' | 'external_wins' | 'local_wins' | 'newest_wins';
export interface SsoFieldMapEntry { source: string; target: string; required?: boolean;
  transform?: 'trim' | 'lower' | 'upper'; fk_entity?: string; default_value?: unknown }
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
export function ssoGetPath(row: Record<string, unknown>, path: string): unknown {
  let cur: unknown = row;
  for (const part of path.split('.')) {
    if (FORBIDDEN.has(part) || cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
export function mapSsoInboundRow(fieldMap: readonly SsoFieldMapEntry[], row: Record<string, unknown>,
  resolveFk: (entity: string, externalId: string) => string | null):
  { mapped: Record<string, unknown>; warnings: string[]; error?: string } {
  const entries = new Map<string, unknown>(); const warnings: string[] = [];
  for (const e of fieldMap) {
    if (e.target.split('.').some((x) => FORBIDDEN.has(x))) return { mapped: {}, warnings, error: `field map target "${e.target}" is not allowed` };
    let value = ssoGetPath(row, e.source);
    if (typeof value === 'string' && e.transform) {
      value = e.transform === 'trim' ? value.trim() : e.transform === 'lower' ? value.trim().toLowerCase() : value.trim().toUpperCase();
    }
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
export function ssoConflictDecision(policy: SsoConflictPolicy,
  input: { local?: Record<string, unknown> | null; provider_updated_at?: string | null; local_updated_at?: string | null },
  mapped: Record<string, unknown>): 'applied' | 'conflict' | 'skipped' {
  if (!input.local) return 'applied';
  const differs = Object.entries(mapped).some(([k, v]) =>
    JSON.stringify(input.local?.[k] ?? null) !== JSON.stringify(v ?? null));
  if (!differs) return 'skipped';
  if (policy === 'external_wins') return 'applied';
  if (policy === 'local_wins') return 'skipped';
  if (policy === 'newest_wins') {
    const p = input.provider_updated_at ? Date.parse(input.provider_updated_at) : NaN;
    const l = input.local_updated_at ? Date.parse(input.local_updated_at) : NaN;
    if (Number.isNaN(p) || Number.isNaN(l) || p === l) return 'conflict';
    return p > l ? 'applied' : 'skipped';
  }
  return 'conflict';
}
/** Follow provider pagination (cursor/next-link/page) to exhaustion; no cap. */
export async function collectSsoPages<T>(fetchPage: (token: string | number | null) =>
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
/** Retry/DLQ for SSO/AAA outbox rows: transient retries, then dead-letter. */
export function ssoRetryDecision(input: { attempt: number; maxAttempts?: number; retryable: boolean }):
  { action: 'retry' | 'dead_letter'; delaySeconds: number } {
  const max = input.maxAttempts ?? 5;
  if (!input.retryable || input.attempt >= max) return { action: 'dead_letter', delaySeconds: 0 };
  return { action: 'retry', delaySeconds: Math.min(3600, 30 * 2 ** Math.max(0, input.attempt - 1)) };
}
export function ssoReportRows(states: Record<string, { enabled?: boolean; deadLetters?: number }>) {
  return SSO_CATALOG.map((e) => ({
    package_no: e.packageNo, key: e.key, catalog_id: e.catalogId, tab: e.tab, tab_key: e.tabKey,
    label_en: e.labelEn, label_ar: e.labelAr, enabled: states[e.key]?.enabled === true,
    default_enabled: false, dead_letters: states[e.key]?.deadLetters ?? 0,
    native_features: e.nativeFeatures.join(','),
  }));
}
export function ssoMobileStatus(states: Record<string, { enabled?: boolean }>, lang: 'ar' | 'en') {
  return SSO_CATALOG.map((e) => ({
    key: e.key, catalog_id: e.catalogId, tab: e.tab,
    label: lang === 'ar' ? e.labelAr : e.labelEn, enabled: states[e.key]?.enabled === true,
  }));
}
