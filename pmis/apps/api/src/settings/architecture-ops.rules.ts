/** ARC 1E pure rules (migrations 999642-999648): SIEM formatting, privacy
 * pseudonyms, perf regression verdicts and the step-up key classes.
 * No I/O here; the service owns every database and network call. */

export type SiemStream = 'audit' | 'security' | 'sign_in' | 'admin';

export interface SiemEvent {
  id: number;
  stream: SiemStream;
  kind: string;
  severity: 'info' | 'warning' | 'critical';
  at: string;
  actor?: string | null;
  detail?: string | null;
}

const CEF_SEVERITY = { info: 3, warning: 6, critical: 9 } as const;

/** CORE-09: min_severity ordering shared by the drain and its tests. */
export type SiemSeverity = SiemEvent['severity'];
export function siemSeverityRank(v: string): number {
  return v === 'critical' ? 3 : v === 'warning' ? 2 : 1;
}
export function siemMeetsMinSeverity(severity: string, minSeverity: string): boolean {
  return siemSeverityRank(severity) >= siemSeverityRank(minSeverity);
}
/** CORE-09: lag is the age of the oldest unsent event, never last_sent_at. */
export function siemLagExceeded(oldestAt: string | null, nowMs: number, thresholdSeconds: number): boolean {
  if (!oldestAt) return false;
  const t = Date.parse(oldestAt);
  return Number.isFinite(t) && nowMs - t > thresholdSeconds * 1000;
}

function cefEscape(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

/** RFC 5424 syslog line carrying a CEF payload (ARC-15 syslog-TLS transport). */
export function siemSyslogLine(e: SiemEvent, host: string): string {
  const pri = 8 * 4 + (e.severity === 'critical' ? 2 : e.severity === 'warning' ? 4 : 6);
  const cef = `CEF:0|TelecomALM|Platform|1|${cefEscape(e.kind)}|${cefEscape(e.kind)}|${CEF_SEVERITY[e.severity]}|`
    + `rt=${Date.parse(e.at) || 0} suser=${cefEscape(e.actor ?? '')} msg=${cefEscape(e.detail ?? '')} cs1=${e.stream} cn1=${e.id}`;
  return `<${pri}>1 ${e.at} ${host} telecom-alm - ${e.stream} - ${cef}`;
}

/** ECS JSON document (ARC-15 HTTPS transport). */
export function siemEcsDocument(e: SiemEvent): Record<string, unknown> {
  return {
    '@timestamp': e.at,
    'event.kind': 'event',
    'event.category': [e.stream === 'sign_in' ? 'authentication' : 'configuration'],
    'event.action': e.kind,
    'event.severity': CEF_SEVERITY[e.severity],
    'user.name': e.actor ?? undefined,
    message: e.detail ?? e.kind,
    'telecom.stream': e.stream,
    'telecom.source_id': e.id,
  };
}

/** Stable pseudonym for anonymised subjects (ARC-16): same input, same
 * output, and the original value is never recoverable from it. The caller
 * supplies a keyed hash; this only shapes the stored replacement. */
export function pseudonymFor(hashHex: string): string {
  return `anon-${hashHex.slice(0, 16)}@invalid`;
}

export type PerfVerdict = 'pass' | 'warn' | 'fail';

/** ARC-23: a regression over the recorded baseline fails only in enforce
 * mode with an established baseline; otherwise it warns, never blocks. */
export function perfRegressionVerdict(input: {
  mode: string;
  baselineEstablished: boolean;
  baselineBytes: number | null;
  currentBytes: number | null;
  regressionLimitPct?: number;
}): { verdict: PerfVerdict; regressionPct: number | null } {
  const { baselineBytes, currentBytes } = input;
  if (!baselineBytes || !currentBytes || baselineBytes <= 0) return { verdict: 'warn', regressionPct: null };
  const regressionPct = Math.round(((currentBytes - baselineBytes) / baselineBytes) * 10000) / 100;
  const limit = input.regressionLimitPct ?? 10;
  if (regressionPct <= limit) return { verdict: 'pass', regressionPct };
  return { verdict: input.mode === 'enforce' && input.baselineEstablished ? 'fail' : 'warn', regressionPct };
}

/** ARC-17: registry keys whose writes must demand a fresh step-up. */
export function stepUpRequiredForKey(key: string): boolean {
  return key.startsWith('security.') || key.startsWith('data_reset.')
    || key.startsWith('integrations.') || key === 'retention'
    || key.includes('retention') || key.startsWith('backup')
    || key === 'ai.actions.enabled' || key === 'ai.actions.auto_allowlist'
    || key.startsWith('ai.actions.modes.');
}

/** ARC-22 cache groups carried by the cache_invalidate NOTIFY channel. */
const CACHE_GROUPS = ['settings', 'roles', 'users', 'permissions'] as const;
export type CacheGroup = (typeof CACHE_GROUPS)[number];
export function isCacheGroup(v: string): v is CacheGroup {
  return (CACHE_GROUPS as readonly string[]).includes(v);
}

/** ARC-21 release signing (Master decision 804): REPLACE may stay only
 * temporarily, as an unsigned draft, while complete key generation/rotation
 * settings and secure offline vault custody exist. The private key never
 * enters this system, CI or a customer host; only the public fingerprint,
 * custody mode and rotation policy are settings. */
export interface ReleaseSigningSettings {
  mode: 'unsigned_draft' | 'signed';
  key_custody: 'offline_vault';
  rotation_days: number;
  public_key_fingerprint: string | null;
  embedded_public_key: 'REPLACE' | 'embedded';
  /** ARC-21 decision 806: public trust-bundle registry state (no private key). */
  trust_bundle_version: number;
  active_key_id: string | null;
}
export const RELEASE_SIGNING_DEFAULTS: ReleaseSigningSettings = {
  mode: 'unsigned_draft', key_custody: 'offline_vault', rotation_days: 365,
  public_key_fingerprint: null, embedded_public_key: 'REPLACE',
  trust_bundle_version: 0, active_key_id: null,
};
export function releaseSigningVerdict(v: ReleaseSigningSettings): { ok: boolean; reason: string } {
  if (v.key_custody !== 'offline_vault') return { ok: false, reason: 'private key custody must stay in the offline vault' };
  if (!Number.isInteger(v.rotation_days) || v.rotation_days < 30 || v.rotation_days > 3650) {
    return { ok: false, reason: 'rotation_days must be between 30 and 3650' };
  }
  if (v.public_key_fingerprint !== null && !/^[0-9a-f]{64}$/.test(v.public_key_fingerprint)) {
    return { ok: false, reason: 'public_key_fingerprint must be a SHA-256 hex fingerprint or null' };
  }
  if (!Number.isInteger(v.trust_bundle_version) || v.trust_bundle_version < 0) {
    return { ok: false, reason: 'trust_bundle_version must be a non-negative integer (anti-rollback)' };
  }
  if (v.active_key_id !== null && !/^[A-Za-z0-9_-]{1,64}$/.test(v.active_key_id)) {
    return { ok: false, reason: 'active_key_id must match a trust-bundle key_id or be null' };
  }
  if (v.mode === 'signed' && (v.embedded_public_key === 'REPLACE' || !v.public_key_fingerprint
      || v.trust_bundle_version < 1 || !v.active_key_id)) {
    return { ok: false, reason: 'signed mode needs the embedded vendor public key, its fingerprint, an active trust-bundle key_id and bundle_version >= 1; until then releases stay unsigned drafts and production refuses unsigned packages' };
  }
  return { ok: true, reason: v.mode === 'signed' ? 'signed releases with offline vault custody' : 'temporary REPLACE: unsigned draft only, generation/rotation settings and vault custody in place' };
}
export function containsPrivateKeyMaterial(v: unknown): boolean {
  return /BEGIN (?:[A-Z ]+ )?PRIVATE KEY/.test(JSON.stringify(v ?? ''));
}
