import { describe, expect, it } from 'vitest';
import {
  MONITORING_PROVIDERS, buildMonitoringRequest, monitoringFingerprint,
  normaliseMonitoringProviders, parseMonitoringWebhook,
} from '../src/integrations/monitoring-adapters';

const cfg = (provider: string) => normaliseMonitoringProviders([
  { provider, enabled: true, base_url: 'https://monitor.example', secret: 's3cr3t-value', routing_key: 'rk-1' },
])[0]!;

describe('native monitoring adapters (package 55)', () => {
  it('covers the seven providers, OFF by default, secret never in fingerprint', () => {
    expect(MONITORING_PROVIDERS).toEqual(['prometheus', 'grafana', 'datadog', 'sentry', 'pagerduty', 'opsgenie', 'zabbix']);
    expect(normaliseMonitoringProviders([{ provider: 'pagerduty' }])[0]!.enabled).toBe(false);
    expect(monitoringFingerprint(cfg('pagerduty'))).toMatch(/^[0-9a-f]{32}$/);
    expect(monitoringFingerprint(cfg('pagerduty'))).not.toContain('s3cr3t');
  });

  it('PagerDuty trigger/acknowledge/resolve share one dedup key', () => {
    const alert = buildMonitoringRequest(cfg('pagerduty'), 'alert', { dedupe_key: 'health-down', failures: 3 });
    expect(alert.url).toContain('/v2/enqueue');
    expect(JSON.parse(alert.body)).toMatchObject({ event_action: 'trigger', dedup_key: 'health-down' });
    const esc = buildMonitoringRequest(cfg('pagerduty'), 'escalate', { dedupe_key: 'health-down', failures: 5 });
    expect(JSON.parse(esc.body).event_action).toBe('acknowledge');
    const rec = buildMonitoringRequest(cfg('pagerduty'), 'recovery', { dedupe_key: 'health-down', failures: 0 });
    expect(JSON.parse(rec.body).event_action).toBe('resolve');
    expect(alert.body).not.toContain('s3cr3t-value');
    expect(alert.body.toLowerCase()).not.toContain('sham');
  });

  it('Opsgenie, Datadog, Grafana, Prometheus and Zabbix build native requests', () => {
    const og = buildMonitoringRequest(cfg('opsgenie'), 'alert', { dedupe_key: 'd1', failures: 2 });
    expect(og.url).toContain('/v2/alerts');
    expect(og.headers.authorization).toBe('GenieKey s3cr3t-value');
    const ogClose = buildMonitoringRequest(cfg('opsgenie'), 'recovery', { dedupe_key: 'd1', failures: 0 });
    expect(ogClose.url).toContain('/v2/alerts/d1/close?identifierType=alias');
    const dd = buildMonitoringRequest(cfg('datadog'), 'alert', { dedupe_key: 'd1', failures: 2 });
    expect(dd.url).toContain('/api/v1/events');
    expect(dd.headers['dd-api-key']).toBe('s3cr3t-value');
    const gf = buildMonitoringRequest(cfg('grafana'), 'alert', { dedupe_key: 'd1', failures: 2 });
    expect(gf.url).toContain('/api/alertmanager/grafana/api/v2/alerts');
    const prom = buildMonitoringRequest(cfg('prometheus'), 'recovery', { dedupe_key: 'd1', failures: 0 });
    expect(prom.url).toContain('/api/v2/alerts');
    expect(JSON.parse(prom.body)[0].endsAt).toBeTruthy();
    const zb = buildMonitoringRequest(cfg('zabbix'), 'test', { dedupe_key: 'd1', failures: 0 });
    expect(JSON.parse(zb.body).method).toBe('apiinfo.version');
    expect(zb.body).not.toContain('s3cr3t-value');
    for (const r of [og, dd, gf, prom]) expect(r.body.toLowerCase()).not.toContain('sham');
  });

  it('Sentry sends an envelope event and resolves by issue id', () => {
    const c = normaliseMonitoringProviders([{ provider: 'sentry', enabled: true, base_url: 'https://sentry.example', secret: 'tok', project_id: '42' }])[0]!;
    const alert = buildMonitoringRequest(c, 'alert', { dedupe_key: 'd1', failures: 2 });
    expect(alert.url).toContain('/api/42/envelope/');
    expect(alert.headers['x-sentry-auth']).toContain('sentry_key=tok');
    expect((alert.body + JSON.stringify(alert.headers)).toLowerCase()).not.toContain('sham');
    const rec = buildMonitoringRequest(c, 'recovery', { dedupe_key: 'd1', failures: 0, external_id: '99' });
    expect(rec.method).toBe('PUT');
    expect(JSON.parse(rec.body)).toEqual({ status: 'resolved' });
  });

  it('inbound webhooks normalise firing/resolved with dedupe identity', () => {
    expect(parseMonitoringWebhook('prometheus', { status: 'firing', alerts: [{ fingerprint: 'fp1', labels: { alertname: 'Down', severity: 'critical' }, annotations: { summary: 'Site down' } }] }))
      .toMatchObject({ external_id: 'fp1', state: 'firing', severity: 'critical' });
    expect(parseMonitoringWebhook('grafana', { status: 'resolved', alerts: [{ fingerprint: 'fp2', labels: { alertname: 'Down' } }] }))
      .toMatchObject({ external_id: 'fp2', state: 'resolved' });
    expect(parseMonitoringWebhook('pagerduty', { event: { event_type: 'incident.resolved', data: { id: 'P1', title: 'Down', urgency: 'high' } } }))
      .toMatchObject({ external_id: 'P1', state: 'resolved' });
    expect(parseMonitoringWebhook('opsgenie', { action: 'Close', alert: { alertId: 'A1', message: 'Down' } }))
      .toMatchObject({ external_id: 'A1', state: 'resolved' });
    expect(parseMonitoringWebhook('datadog', { id: '123', alert_type: 'error', title: 'Down' }))
      .toMatchObject({ external_id: '123', state: 'firing' });
    expect(parseMonitoringWebhook('sentry', { action: 'resolved', data: { issue: { id: '7', title: 'Boom', level: 'error' } } }))
      .toMatchObject({ external_id: '7', state: 'resolved' });
    expect(parseMonitoringWebhook('zabbix', { event_id: '55', status: 'PROBLEM', name: 'Down', severity: 'High' }))
      .toMatchObject({ external_id: '55', state: 'firing' });
    expect(parseMonitoringWebhook('prometheus', { nope: true })).toBeNull();
  });
});
