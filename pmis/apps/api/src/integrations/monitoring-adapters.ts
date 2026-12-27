/**
 * Native monitoring/alerting adapters (package 55): Prometheus Alertmanager,
 * Grafana, Datadog, Sentry, PagerDuty, Opsgenie and Zabbix, spoken in each
 * provider's own API with machine authentication from the sealed secret.
 * Pure request building + inbound webhook normalisation; transport stays the
 * pinned-https sender in external-monitor.service.ts and every payload
 * carries status words only (zero secrets in bodies; credentials travel in
 * headers, or as the provider's routing key field where that is the API).
 * Alert / escalate / recovery share one dedupe identity per incident so the
 * external incident and the local ticket close in sync.
 */
import { createHash } from 'node:crypto';

export const MONITORING_PROVIDERS = [
  'prometheus', 'grafana', 'datadog', 'sentry', 'pagerduty', 'opsgenie', 'zabbix',
] as const;
export type MonitoringProvider = (typeof MONITORING_PROVIDERS)[number];
export type MonitoringAction = 'alert' | 'escalate' | 'recovery' | 'test';

export interface MonitoringProviderConfig {
  provider: MonitoringProvider;
  enabled: boolean;
  /** Provider base URL (https). Empty uses the provider's public API host. */
  base_url: string;
  /** Sealed machine credential, decrypted in memory only; never returned. */
  secret: string;
  /** PagerDuty routing key / Opsgenie team / Datadog site selector. */
  routing_key: string;
  /** Sentry project id. */
  project_id: string;
  /** Custom inbound field mapping (point 6): local field -> provider JSON
   * dot path, e.g. { external_id: 'incident.id', summary: 'incident.title' }. */
  field_map: Record<string, string>;
  /** Duplicate incident conflict policy for the linked local ticket. */
  conflict_policy: 'newest_wins' | 'keep_first';
}

const PUBLIC_BASE: Record<MonitoringProvider, string> = {
  prometheus: '',
  grafana: '',
  datadog: 'https://api.datadoghq.com',
  sentry: 'https://sentry.io',
  pagerduty: 'https://events.pagerduty.com',
  opsgenie: 'https://api.opsgenie.com',
  zabbix: '',
};

/** Validate/normalise the admin-entered provider list. Unknown providers refuse. */
export function normaliseMonitoringProviders(raw: unknown): MonitoringProviderConfig[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('monitoring providers must be a list');
  const out: MonitoringProviderConfig[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MONITORING_PROVIDERS.length)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('each monitoring provider must be an object');
    }
    const r = item as Record<string, unknown>;
    const provider = MONITORING_PROVIDERS.find((p) => p === r.provider);
    if (!provider) throw new Error(`unknown monitoring provider: ${String(r.provider)}`);
    if (seen.has(provider)) throw new Error(`duplicate monitoring provider: ${provider}`);
    seen.add(provider);
    const baseUrl = typeof r.base_url === 'string' ? r.base_url.trim().replace(/\/+$/, '').slice(0, 500) : '';
    if (baseUrl && !/^https:\/\/[^/\s]+/.test(baseUrl)) {
      throw new Error(`${provider} base_url must be an https URL`);
    }
    out.push({
      provider,
      enabled: r.enabled === true,
      base_url: baseUrl,
      secret: typeof r.secret === 'string' ? r.secret.slice(0, 4000) : '',
      routing_key: typeof r.routing_key === 'string' ? r.routing_key.trim().slice(0, 200) : '',
      project_id: typeof r.project_id === 'string' ? r.project_id.trim().slice(0, 60) : '',
      field_map: normaliseMonitoringFieldMap(r.field_map),
      conflict_policy: r.conflict_policy === 'keep_first' ? 'keep_first' : 'newest_wins',
    });
  }
  return out;
}

/** Config fingerprint (point 4): binds a test result to the exact shape probed; no secret value. */
export function monitoringFingerprint(cfg: MonitoringProviderConfig): string {
  return createHash('sha256').update(JSON.stringify({
    provider: cfg.provider, base_url: cfg.base_url,
    routing_key: cfg.routing_key, project_id: cfg.project_id,
    secret_configured: Boolean(cfg.secret),
  })).digest('hex').slice(0, 32);
}

const FIELD_MAP_KEYS = ['external_id', 'state', 'severity', 'summary'] as const;

/** Admin field map, sanitised: known local fields, safe dot paths only. */
export function normaliseMonitoringFieldMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const k of FIELD_MAP_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'string' && /^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+){0,6}$/.test(v.trim())) {
      out[k] = v.trim();
    }
  }
  return out;
}

function atPath(raw: unknown, path: string): unknown {
  let cur: unknown = raw;
  for (const part of path.split('.')) {
    if (typeof cur !== 'object' || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/**
 * Duplicate-incident conflict decision (point 6): a repeat webhook for the
 * same provider+external_id either replaces the linked state (newest_wins,
 * the sync default) or is ignored once resolved (keep_first never reopens).
 */
export function monitoringConflictDecision(
  existingState: 'firing' | 'resolved' | null,
  incomingState: 'firing' | 'resolved',
  policy: 'newest_wins' | 'keep_first',
): 'apply' | 'ignore' {
  if (!existingState || existingState === incomingState) return 'apply';
  if (policy === 'keep_first' && existingState === 'resolved') return 'ignore';
  return 'apply';
}

export interface MonitoringRequest {
  method: 'POST' | 'PUT' | 'GET';
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface MonitoringEvent {
  dedupe_key: string;
  failures: number;
  external_id?: string;
  summary?: string;
}

const summaryOf = (action: MonitoringAction, ev: MonitoringEvent): string =>
  (ev.summary ?? (action === 'recovery'
    ? 'External monitoring recovered'
    : action === 'test'
      ? 'External monitoring connection test'
      : `External monitoring ${action}: sustained health failure (${ev.failures} consecutive)`)).slice(0, 300);

/** Build the provider-native request for one alert/escalate/recovery/test. */
export function buildMonitoringRequest(
  cfg: MonitoringProviderConfig, action: MonitoringAction, ev: MonitoringEvent, now = new Date(),
): MonitoringRequest {
  const base = cfg.base_url || PUBLIC_BASE[cfg.provider];
  const summary = summaryOf(action, ev);
  const json = (url: string, body: unknown, headers: Record<string, string> = {}, method: 'POST' | 'PUT' = 'POST'): MonitoringRequest => ({
    method, url, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  switch (cfg.provider) {
    case 'pagerduty': {
      const eventAction = action === 'recovery' ? 'resolve'
        : action === 'escalate' ? 'acknowledge' : 'trigger';
      return json(`${base}/v2/enqueue`, {
        routing_key: cfg.routing_key || cfg.secret,
        event_action: eventAction,
        dedup_key: ev.dedupe_key,
        payload: {
          summary, source: 'sham-external-monitoring',
          severity: action === 'recovery' ? 'info' : 'critical',
          timestamp: now.toISOString(),
          custom_details: { consecutive_failures: ev.failures, status: action === 'recovery' ? 'ok' : 'down' },
        },
      });
    }
    case 'opsgenie': {
      const headers = { authorization: `GenieKey ${cfg.secret}` };
      if (action === 'recovery') {
        return json(
          `${base}/v2/alerts/${encodeURIComponent(ev.dedupe_key)}/close?identifierType=alias`,
          { note: summary }, headers);
      }
      if (action === 'escalate') {
        return json(
          `${base}/v2/alerts/${encodeURIComponent(ev.dedupe_key)}/acknowledge?identifierType=alias`,
          { note: summary }, headers);
      }
      return json(`${base}/v2/alerts`, {
        message: summary, alias: ev.dedupe_key, priority: 'P1',
        description: 'Sustained health failure reported by external monitoring. Status words only.',
        tags: ['sham', 'external-monitoring'],
        details: { consecutive_failures: String(ev.failures), status: 'down' },
      }, headers);
    }
    case 'datadog': {
      return json(`${base}/api/v1/events`, {
        title: summary,
        text: `External monitoring ${action}. Consecutive failures: ${ev.failures}.`,
        alert_type: action === 'recovery' ? 'success' : action === 'test' ? 'info' : 'error',
        source_type_name: 'sham',
        aggregation_key: ev.dedupe_key,
        tags: ['source:sham', 'service:external-monitoring', `action:${action}`],
      }, { 'dd-api-key': cfg.secret });
    }
    case 'sentry': {
      if (action === 'recovery' && ev.external_id) {
        return json(
          `${base}/api/0/issues/${encodeURIComponent(ev.external_id)}/`,
          { status: 'resolved' },
          { authorization: `Bearer ${cfg.secret}` }, 'PUT');
      }
      const eventId = createHash('md5').update(`${ev.dedupe_key}:${action}`).digest('hex');
      const envelope = [
        JSON.stringify({ event_id: eventId, sent_at: now.toISOString() }),
        JSON.stringify({ type: 'event' }),
        JSON.stringify({
          event_id: eventId, timestamp: now.toISOString(), platform: 'other',
          level: action === 'test' ? 'info' : 'error',
          logger: 'sham.external-monitoring',
          message: { formatted: summary },
          fingerprint: [ev.dedupe_key],
          tags: { source: 'sham', action },
          extra: { consecutive_failures: ev.failures, status: action === 'recovery' ? 'ok' : 'down' },
        }),
      ].join('\n');
      return {
        method: 'POST',
        url: `${base}/api/${encodeURIComponent(cfg.project_id)}/envelope/`,
        headers: {
          'content-type': 'application/x-sentry-envelope',
          'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${cfg.secret}, sentry_client=sham-external-monitoring/1`,
        },
        body: envelope,
      };
    }
    case 'grafana':
    case 'prometheus': {
      const path = cfg.provider === 'grafana'
        ? '/api/alertmanager/grafana/api/v2/alerts'
        : '/api/v2/alerts';
      const alert: Record<string, unknown> = {
        labels: {
          alertname: 'ShamExternalMonitoringDown', severity: 'critical',
          source: 'sham', dedupe_key: ev.dedupe_key,
        },
        annotations: { summary },
        startsAt: now.toISOString(),
        generatorURL: 'sham://external-monitoring',
      };
      if (action === 'recovery') alert.endsAt = now.toISOString();
      return json(`${base}${path}`, [alert],
        cfg.secret ? { authorization: `Bearer ${cfg.secret}` } : {});
    }
    case 'zabbix': {
      // JSON-RPC: test proves the API; alert/escalate acknowledge the linked
      // problem event, recovery closes it through event.acknowledge with the
      // close action where the trigger allows manual close.
      const method = action === 'test' ? 'apiinfo.version' : 'event.acknowledge';
      const params = action === 'test' ? {}
        : {
            eventids: ev.external_id ? [ev.external_id] : [],
            action: action === 'recovery' ? 1 : 2,
            message: summary,
          };
      return json(`${base}/api_jsonrpc.php`, {
        jsonrpc: '2.0', method, params, id: 1,
        ...(action === 'test' ? {} : { auth: cfg.secret }),
      });
    }
    default:
      throw new Error(`unknown monitoring provider: ${String(cfg.provider)}`);
  }
}

export interface MonitoringWebhookEvent {
  provider: MonitoringProvider;
  external_id: string;
  state: 'firing' | 'resolved';
  severity: string;
  summary: string;
}

const asRecord = (v: unknown): Record<string, unknown> =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const text = (v: unknown, max = 300): string =>
  (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '');

/**
 * Normalise one inbound provider webhook to the local incident shape.
 * Returns null for a payload that names no incident (never guessed).
 * The caller applies it to the linked local ticket (create on firing,
 * resolve on resolved) through the definer door, deduped by external_id.
 */
export function parseMonitoringWebhook(
  provider: MonitoringProvider, raw: unknown,
  fieldMap: Record<string, string> = {},
): MonitoringWebhookEvent | null {
  const mapped = applyMonitoringFieldMap(provider, raw, fieldMap);
  if (mapped) return mapped;
  const r = asRecord(raw);
  switch (provider) {
    case 'prometheus':
    case 'grafana': {
      const alerts = Array.isArray(r.alerts) ? r.alerts : [];
      const first = asRecord(alerts[0]);
      const labels = asRecord(first.labels);
      const annotations = asRecord(first.annotations);
      const externalId = text(first.fingerprint, 200) || text(labels.dedupe_key, 200);
      if (!externalId) return null;
      const status = text(first.status) || text(r.status);
      return {
        provider, external_id: externalId,
        state: status === 'resolved' ? 'resolved' : 'firing',
        severity: text(labels.severity, 40) || 'warning',
        summary: text(annotations.summary) || text(labels.alertname) || 'Monitoring alert',
      };
    }
    case 'pagerduty': {
      const event = asRecord(r.event);
      const data = asRecord(event.data);
      const externalId = text(data.id, 200);
      if (!externalId) return null;
      const type = text(event.event_type);
      return {
        provider, external_id: externalId,
        state: type.includes('resolved') ? 'resolved' : 'firing',
        severity: text(data.urgency, 40) || 'high',
        summary: text(data.title) || 'PagerDuty incident',
      };
    }
    case 'opsgenie': {
      const alert = asRecord(r.alert);
      const externalId = text(alert.alertId, 200) || text(alert.alias, 200);
      if (!externalId) return null;
      const action = text(r.action);
      return {
        provider, external_id: externalId,
        state: /close|resolve/i.test(action) ? 'resolved' : 'firing',
        severity: text(alert.priority, 40) || 'P2',
        summary: text(alert.message) || 'Opsgenie alert',
      };
    }
    case 'datadog': {
      const externalId = text(r.id, 200) || text(r.event_id, 200);
      if (!externalId) return null;
      const type = text(r.alert_type);
      return {
        provider, external_id: externalId,
        state: type === 'success' || r.resolved === true ? 'resolved' : 'firing',
        severity: type || 'error',
        summary: text(r.title) || 'Datadog event',
      };
    }
    case 'sentry': {
      const data = asRecord(r.data);
      const issue = asRecord(data.issue);
      const externalId = text(issue.id, 200);
      if (!externalId) return null;
      const action = text(r.action);
      return {
        provider, external_id: externalId,
        state: action === 'resolved' || text(issue.status) === 'resolved' ? 'resolved' : 'firing',
        severity: text(issue.level, 40) || 'error',
        summary: text(issue.title) || 'Sentry issue',
      };
    }
    case 'zabbix': {
      const externalId = text(r.event_id, 200) || text(r.eventid, 200);
      if (!externalId) return null;
      const status = text(r.status).toUpperCase();
      return {
        provider, external_id: externalId,
        state: status === 'OK' || status === 'RESOLVED' ? 'resolved' : 'firing',
        severity: text(r.severity, 40) || 'warning',
        summary: text(r.name) || 'Zabbix problem',
      };
    }
    default:
      return null;
  }
}

/**
 * Custom field mapping first (point 6): when the admin mapped external_id,
 * the incident is read from the mapped provider paths; unmapped fields fall
 * back to the native parser by returning null here.
 */
export function applyMonitoringFieldMap(
  provider: MonitoringProvider, raw: unknown, fieldMap: Record<string, string>,
): MonitoringWebhookEvent | null {
  const map = normaliseMonitoringFieldMap(fieldMap);
  if (!map.external_id) return null;
  const externalId = text(atPath(raw, map.external_id), 200);
  if (!externalId) return null;
  const stateRaw = map.state ? text(atPath(raw, map.state), 40).toLowerCase() : '';
  return {
    provider,
    external_id: externalId,
    state: /resolved|closed|ok|success/.test(stateRaw) ? 'resolved' : 'firing',
    severity: (map.severity ? text(atPath(raw, map.severity), 40) : '') || 'warning',
    summary: (map.summary ? text(atPath(raw, map.summary)) : '') || 'Monitoring alert',
  };
}
