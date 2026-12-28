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
export const CACHE_GROUPS = ['settings', 'roles', 'users'] as const;
export type CacheGroup = (typeof CACHE_GROUPS)[number];
export function isCacheGroup(v: string): v is CacheGroup {
  return (CACHE_GROUPS as readonly string[]).includes(v);
}
