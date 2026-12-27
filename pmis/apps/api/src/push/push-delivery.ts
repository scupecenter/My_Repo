import { createHash } from 'node:crypto';

/**
 * Packages 8 / 23 / 60 push delivery rules, shared by Web Push (VAPID),
 * FCM/APNs (connect_mobile_push) and Expo/OneSignal: endpoint SSRF refusal,
 * delivery-outcome classification for the delivery log and dead-letter
 * queue, token pruning, and the test-before-activate fingerprint gate.
 * Pure functions; secrets never appear in any return value.
 */
export type PushOutcomeKind = 'delivered' | 'prune_token' | 'retry' | 'dead_letter';

export interface PushOutcome {
  kind: PushOutcomeKind;
  status: number;
  /** Seconds to wait before retry, when the provider asked for one. */
  retryAfterSeconds: number | null;
  reason: string;
}

/** Classify one provider answer for the delivery log (point 7). */
export function classifyPushOutcome(
  status: number, retryAfterHeader?: string | null, providerCode?: string | null,
): PushOutcome {
  const retryAfter = retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim())
    ? Number(retryAfterHeader.trim()) : null;
  const code = (providerCode ?? '').toLowerCase();
  if (['unregistered', 'invalidregistration', 'notregistered', 'baddevicetoken',
      'devicenotregistered', 'messaging/registration-token-not-registered'].includes(code)) {
    return { kind: 'prune_token', status, retryAfterSeconds: null, reason: 'token_gone' };
  }
  if (status >= 200 && status < 300) {
    return { kind: 'delivered', status, retryAfterSeconds: null, reason: 'accepted' };
  }
  if (status === 404 || status === 410) {
    return { kind: 'prune_token', status, retryAfterSeconds: null, reason: 'token_gone' };
  }
  if (status === 429 || status >= 500 || code === 'messaging/server-unavailable') {
    return { kind: 'retry', status, retryAfterSeconds: retryAfter, reason: 'provider_busy' };
  }
  return { kind: 'dead_letter', status, retryAfterSeconds: null, reason: 'permanent_refusal' };
}

const PRIVATE_V4 = [
  /^10\./, /^127\./, /^0\./, /^169\.254\./, /^192\.168\./, /^192\.0\.[02]\./,
  /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^198\.(1[89])\./, /^198\.51\.100\./, /^203\.0\.113\./,
  /^(22[4-9]|23\d|24\d|25[0-5])\./,
];

/**
 * Web Push subscription endpoint refusal (SSRF, point 7): https only, no
 * embedded credentials, no private/loopback/link-local IP literal, no
 * localhost names. DNS answers are additionally pinned by pinned-https.
 */
export function pushEndpointProblem(endpoint: string): string | null {
  let url: URL;
  try { url = new URL(endpoint); } catch { return 'endpoint_not_a_url'; }
  if (url.protocol !== 'https:') return 'endpoint_not_https';
  if (url.username || url.password) return 'endpoint_has_credentials';
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    return 'endpoint_localhost';
  }
  if (PRIVATE_V4.some((re) => re.test(host))) return 'endpoint_private_address';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host)?.[1];
  if (mapped && PRIVATE_V4.some((re) => re.test(mapped))) return 'endpoint_private_address';
  if (host.includes(':') && (/^::1?$/.test(host) || /^f[cd]/.test(host) || /^fe[89ab]/.test(host)
      || /^2001:db8:/.test(host))) {
    return 'endpoint_private_address';
  }
  return null;
}

/** VAPID subject must be a mailto: or https: contact, never a bare host. */
export function vapidSubjectProblem(subject: string): string | null {
  if (/^mailto:[^@\s]+@[^@\s]+$/.test(subject)) return null;
  try {
    const url = new URL(subject);
    return url.protocol === 'https:' ? null : 'vapid_subject_not_https';
  } catch { return 'vapid_subject_invalid'; }
}

/** FCM/APNs/Expo device-token shape check before any send is attempted. */
export function deviceTokenProblem(
  platform: 'android' | 'ios' | 'expo' | 'onesignal', token: string,
): string | null {
  if (!token || token.length > 4096 || /\s/.test(token)) return 'token_shape';
  if (platform === 'ios' && !/^[0-9a-fA-F]{64}$/.test(token)) return 'apns_token_shape';
  if (platform === 'expo' && !/^Expo(nent)?PushToken\[[^\]]+\]$/.test(token)) return 'expo_token_shape';
  if (platform === 'android' && token.length < 32) return 'fcm_token_shape';
  if (platform === 'onesignal' && !/^[0-9a-fA-F-]{36}$/.test(token)) return 'onesignal_token_shape';
  return null;
}

/** Test-before-activate fingerprint gate (point 4); no secret inside. */
export function pushConfigFingerprint(cfg: Record<string, unknown>): string {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg).sort(([a], [b]) => a.localeCompare(b))) {
    if (/secret|private|key|password|token/i.test(k)) safe[k] = v ? createHash('sha256').update(String(v)).digest('hex') : null;
    else safe[k] = v;
  }
  return createHash('sha256').update(JSON.stringify(safe)).digest('hex');
}

export function pushActivationVerdict(input: {
  enabled: boolean; fingerprint: string;
  testedFingerprint: string | null; testOk: boolean;
}): { allowed: boolean; reason: string } {
  if (!input.enabled) return { allowed: true, reason: 'off' };
  if (!input.testOk || input.testedFingerprint !== input.fingerprint) {
    return { allowed: false, reason: 'test_connection_required' };
  }
  return { allowed: true, reason: 'tested' };
}

/** Complete delete (point 5) for a push provider configuration. */
export function pushDeletePlan(provider: string): string[] {
  return [
    `delete ${provider} configuration`,
    `delete sealed ${provider} secrets`,
    `delete ${provider} device subscriptions and links`,
    'keep historical delivery log read-only',
  ];
}

/** Canonical Expo/OneSignal fingerprint shared with push_provider_fingerprint (999987).
 * The sealed secret contributes only its SHA-256, so rotating the secret changes the
 * fingerprint (a test recorded for the old secret can never enable the new one) while
 * neither the secret nor its sealed form appears in the fingerprint input beyond the hash. */
export function pushProviderFingerprint(
  provider: string, appId: string, secretEnc: string | null,
  fieldMapping: Record<string, string> = {}, conflictPolicy = 'newest_wins',
): string {
  const mapping = Object.entries(fieldMapping).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`).join(',');
  const secretHash = secretEnc ? createHash('sha256').update(secretEnc).digest('hex') : '';
  return createHash('sha256')
    .update([provider, appId, secretHash, mapping, conflictPolicy].join('|')).digest('hex');
}

/** Field mapping (point 6): rename outbound data keys per the saved mapping; unmapped keys pass through. */
export function applyFieldMapping(
  data: Record<string, string>, mapping: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(data)) out[mapping[k] ?? k] = v;
  return out;
}

/** Conflict policy (point 6) for a device token re-registering to another person. */
export function pushConflictVerdict(
  policy: string, sameOwner: boolean,
): { allowed: boolean; reason: string } {
  if (sameOwner) return { allowed: true, reason: 'same_owner' };
  if (policy === 'keep_first') return { allowed: false, reason: 'conflict_keep_first' };
  if (policy === 'reject') return { allowed: false, reason: 'conflict_rejected' };
  return { allowed: true, reason: 'newest_wins' };
}

/** Dedupe (point 7): one send per device token per pass, first occurrence wins. */
export function dedupeByToken<T extends { device_token: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(r.device_token) ? false : (seen.add(r.device_token), true)));
}

/** Cursor pagination (point 6) for incoming subscription/receipt lists. */
export function paginatePush<T extends { id: string }>(
  rows: T[], limit: number, cursor?: string | null,
): { items: T[]; next_cursor: string | null } {
  const lim = Math.max(1, Math.min(limit || 50, 200));
  const found = cursor ? rows.findIndex((r) => r.id === cursor) : -1;
  if (cursor && found < 0) return { items: [], next_cursor: null };
  const start = cursor ? found + 1 : 0;
  const items = rows.slice(start, start + lim);
  const next = start + lim < rows.length ? items[items.length - 1]!.id : null;
  return { items, next_cursor: next };
}

/** Fixed official hosts per provider (point 7): every external push request
 * goes only to these hosts, over pinned HTTPS (pinned-https resolves once,
 * refuses non-public answers and connects to the validated addresses). */
export const PINNED_PUSH_HOSTS: Record<string, readonly string[]> = {
  apns: ['api.push.apple.com', 'api.sandbox.push.apple.com'],
  fcm: ['fcm.googleapis.com', 'oauth2.googleapis.com'],
  expo: ['exp.host'],
  onesignal: ['api.onesignal.com'],
};

/** APNs host for the saved sandbox switch; no other Apple host is reachable. */
export function apnsPushHost(sandbox: boolean): string {
  return sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
}

/** Refuse any provider URL that is not https on that provider's fixed host
 * (no credentials, no look-alike subdomains, no private literals). */
export function pushPinnedHostProblem(provider: string, url: string): string | null {
  const allowed = PINNED_PUSH_HOSTS[provider];
  if (!allowed) return 'push_provider_unknown';
  let parsed: URL;
  try { parsed = new URL(url); } catch { return 'push_url_invalid'; }
  if (parsed.protocol !== 'https:') return 'push_host_not_https';
  if (parsed.username || parsed.password) return 'push_host_has_credentials';
  if (!allowed.includes(parsed.hostname.toLowerCase())) return 'push_host_not_allowed';
  return null;
}

/** Central catalogue (package 1) entries, packages 8/23/60: Settings tab 2
 * messaging_notifications, ar/en, OFF by default, sealed secrets only. */
export const PUSH_PROVIDER_CATALOG = [
  { key: 'web', catalogId: 'push-notifications', packageNo: 8, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Web Push (VAPID)', labelAr: 'إشعارات الويب', defaultEnabled: false,
    secretFields: ['vapid_private_key'], hosts: [], direction: 'outbound', conflictPolicy: 'newest_wins' },
  { key: 'fcm', catalogId: 'fcm', packageNo: 23, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Firebase Cloud Messaging', labelAr: 'إشعارات فايربيس', defaultEnabled: false,
    secretFields: ['service_account'], hosts: ['fcm.googleapis.com'], direction: 'outbound', conflictPolicy: 'newest_wins' },
  { key: 'apns', catalogId: 'apns', packageNo: 23, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Apple Push (APNs)', labelAr: 'إشعارات آبل', defaultEnabled: false,
    secretFields: ['p8_key'], hosts: ['api.push.apple.com', 'api.sandbox.push.apple.com'], direction: 'outbound', conflictPolicy: 'newest_wins' },
  { key: 'expo', catalogId: 'expo', packageNo: 60, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Expo notifications', labelAr: 'إشعارات إكسبو', defaultEnabled: false,
    secretFields: ['access_token'], hosts: ['exp.host'], direction: 'inbound_outbound', conflictPolicy: 'newest_wins' },
  { key: 'onesignal', catalogId: 'onesignal', packageNo: 60, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'OneSignal', labelAr: 'ون سيجنال', defaultEnabled: false,
    secretFields: ['rest_api_key'], hosts: ['api.onesignal.com'], direction: 'inbound_outbound', conflictPolicy: 'newest_wins' },
] as const;
/** Report Center + mobile rows (no secret/token material). */
export function pushReportRows(states: Record<string, { enabled?: boolean; deadLetters?: number }>) {
  return PUSH_PROVIDER_CATALOG.map((e) => ({
    package_no: e.packageNo, key: e.key, catalog_id: e.catalogId, tab: e.tab, tab_key: e.tabKey,
    label_en: e.labelEn, label_ar: e.labelAr, enabled: states[e.key]?.enabled === true,
    default_enabled: false, dead_letters: states[e.key]?.deadLetters ?? 0,
  }));
}
export function pushMobileStatus(states: Record<string, { enabled?: boolean }>, lang: 'ar' | 'en') {
  return PUSH_PROVIDER_CATALOG.map((e) => ({
    key: e.key, catalog_id: e.catalogId, tab: e.tab,
    label: lang === 'ar' ? e.labelAr : e.labelEn, enabled: states[e.key]?.enabled === true,
  }));
}
