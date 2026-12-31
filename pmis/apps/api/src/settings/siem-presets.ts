/**
 * CON-11: SIEM export presets and the sealed-token header rules.
 * Splunk HEC, Elastic, QRadar/ArcSight syslog were API-only with no screen
 * and no token at all; these pure helpers name each preset's transport,
 * format and auth header so the Settings screen and the drain agree.
 * The token itself is sealed server-side and never returned to the web.
 */
export type SiemPreset = 'custom' | 'splunk_hec' | 'elastic' | 'qradar_syslog' | 'arcsight_syslog';

export interface SiemPresetSpec {
  preset: SiemPreset;
  transport: 'https_json' | 'syslog_tls';
  format: 'ecs' | 'cef';
  headerName: string;
  headerPrefix: string;
  endpointHint: string;
}

export const SIEM_PRESETS: Record<SiemPreset, SiemPresetSpec> = {
  custom: { preset: 'custom', transport: 'https_json', format: 'ecs', headerName: 'Authorization', headerPrefix: 'Bearer ', endpointHint: 'https://siem.example.com/collect' },
  splunk_hec: { preset: 'splunk_hec', transport: 'https_json', format: 'ecs', headerName: 'Authorization', headerPrefix: 'Splunk ', endpointHint: 'https://splunk.example.com:8088/services/collector/event' },
  elastic: { preset: 'elastic', transport: 'https_json', format: 'ecs', headerName: 'Authorization', headerPrefix: 'ApiKey ', endpointHint: 'https://elastic.example.com:9200/_bulk' },
  qradar_syslog: { preset: 'qradar_syslog', transport: 'syslog_tls', format: 'cef', headerName: '', headerPrefix: '', endpointHint: 'syslog-tls://qradar.example.com:6514' },
  arcsight_syslog: { preset: 'arcsight_syslog', transport: 'syslog_tls', format: 'cef', headerName: '', headerPrefix: '', endpointHint: 'syslog-tls://arcsight.example.com:6514' },
};

export function siemPresetSpec(preset: unknown): SiemPresetSpec {
  return typeof preset === 'string' && preset in SIEM_PRESETS
    ? SIEM_PRESETS[preset as SiemPreset] : SIEM_PRESETS.custom;
}

/** Apply a preset to a config draft: transport/format/header follow the preset. */
export function applySiemPreset<T extends Record<string, unknown>>(config: T, preset: SiemPreset): T {
  const spec = SIEM_PRESETS[preset];
  return { ...config, preset, transport: spec.transport, format: spec.format, header_name: spec.headerName };
}

/**
 * The auth header for one send. A custom header name wins; the preset
 * prefix (Splunk / ApiKey / Bearer) is added unless already present.
 * No token, no header: syslog presets authenticate by TLS + CA instead.
 */
export function siemAuthHeaders(
  cfg: { preset?: unknown; header_name?: unknown },
  token: string | null | undefined,
): Record<string, string> {
  if (!token) return {};
  const spec = siemPresetSpec(cfg.preset);
  const name = typeof cfg.header_name === 'string' && cfg.header_name.trim() !== ''
    ? cfg.header_name.trim() : spec.headerName;
  if (!name) return {};
  if (!/^[A-Za-z0-9-]{1,64}$/.test(name)) throw new Error('SIEM header name is invalid');
  const value = spec.headerPrefix && !token.startsWith(spec.headerPrefix)
    ? `${spec.headerPrefix}${token}` : token;
  return { [name]: value };
}

/** Private CA from Settings: a PEM certificate, never a private key. */
export function siemCaProblem(pem: unknown): string | null {
  if (pem === undefined || pem === null || pem === '') return null;
  if (typeof pem !== 'string') return 'The CA must be PEM text.';
  if (pem.includes('PRIVATE KEY')) return 'Paste the CA certificate only, never a private key.';
  if (!pem.includes('-----BEGIN CERTIFICATE-----') || !pem.includes('-----END CERTIFICATE-----')) {
    return 'The CA must be a PEM certificate.';
  }
  return null;
}

/**
 * Cursor rule (acceptance): the cursor advances only after the receiver
 * accepted the batch. A stopped receiver keeps last_id exactly where it
 * was, so nothing is lost and the next drain resends the same events.
 */
export function siemCursorAfter(lastId: number, batchLastId: number, accepted: boolean): number {
  return accepted ? Math.max(lastId, batchLastId) : lastId;
}

/** Lag shown on the screen: seconds since the last accepted send. */
export function siemLagSeconds(lastSentAt: string | null | undefined, nowMs: number): number | null {
  if (!lastSentAt) return null;
  const t = Date.parse(lastSentAt);
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((nowMs - t) / 1000));
}
