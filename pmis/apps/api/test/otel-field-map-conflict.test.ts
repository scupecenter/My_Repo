import { describe, expect, it } from 'vitest';
import { applyFieldMap, dedupeSpans, normaliseFieldMap, normalizeOtelSettings, otlpTracePayload, OTEL_DEFAULTS, type SpanRecord } from '../src/observability/otel';
import { connectorTemplate } from '../src/integrations/framework/connector-templates';

const span = (status: SpanRecord['status']): SpanRecord => ({
  trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16), parent_span_id: null,
  name: 'GET /x', kind: 'server', start_unix_ms: 0, duration_ms: 1, status,
  attributes: { 'http.route': '/x' }, links: [],
  request_id: null, job_run_id: null, connector_key: null, dlq_item_id: null,
});

describe('package 40 point 6: field mapping + conflict policy', () => {
  it('normalises and applies a custom field map, dropping unsafe names', () => {
    expect(normaliseFieldMap({ 'http.route': 'route', 'bad name': 'x', ok: 3 }))
      .toEqual({ 'http.route': 'route' });
    expect(applyFieldMap({ 'http.route': '/x', other: 1 }, { 'http.route': 'route' }))
      .toEqual({ route: '/x', other: 1 });
  });
  it('settings carry field_map and conflict_policy, OFF-safe defaults', () => {
    const s = normalizeOtelSettings({ field_map: { a: 'b' }, conflict_policy: 'newest_wins' });
    expect(s.field_map).toEqual({ a: 'b' });
    expect(s.conflict_policy).toBe('newest_wins');
    expect(normalizeOtelSettings(null).conflict_policy).toBe('keep_first');
  });
  it('duplicate spans resolve by the configured policy', () => {
    expect(dedupeSpans([span('ok'), span('error')], 'keep_first')[0]?.status).toBe('ok');
    expect(dedupeSpans([span('ok'), span('error')], 'newest_wins')[0]?.status).toBe('error');
  });
  it('exported payload uses mapped attribute names', () => {
    const payload = JSON.stringify(otlpTracePayload([span('ok')],
      { ...OTEL_DEFAULTS, field_map: { 'http.route': 'route' } }));
    expect(payload).toContain('"key":"route"');
    expect(payload).not.toContain('http.route');
  });
  it('catalog carries the OTel monitoring template, OFF by default', () => {
    const t = connectorTemplate('otel_monitoring');
    expect(t?.provider).toBe('opentelemetry');
    expect(t?.config_defaults.enabled).toBe(false);
    expect(t?.secret_fields).toContain('exporter_secret');
  });
});
