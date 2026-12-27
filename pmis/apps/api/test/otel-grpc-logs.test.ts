import { describe, expect, it } from 'vitest';
import { OTEL_DEFAULTS, exporterFingerprint, normalizeOtelSettings, otlpLogsPayload, type SpanRecord } from '../src/observability/otel';
import { encodeOtlpGrpcLogs, encodeOtlpGrpcMetrics, encodeOtlpGrpcTraces, grpcFrame, parseGrpcStatus } from '../src/observability/otlp-grpc';

const span: SpanRecord = {
  trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16), parent_span_id: null,
  name: 'GET /sites', kind: 'server', start_unix_ms: 1767225600000, duration_ms: 12.5,
  status: 'error', attributes: { 'http.route': '/sites', 'http.status_code': 500 },
  request_id: 'req-1', job_run_id: null, connector_key: null, dlq_item_id: null, links: [],
};

describe('OTLP gRPC + logs (package 40)', () => {
  it('protocol and logs settings normalize, default http/json with logs on', () => {
    expect(OTEL_DEFAULTS.exporter.protocol).toBe('http/json');
    expect(OTEL_DEFAULTS.exporter.logs_enabled).toBe(true);
    const s = normalizeOtelSettings({ exporter: { protocol: 'grpc', logs_enabled: false, endpoint: 'https://collector:4317' } });
    expect(s.exporter.protocol).toBe('grpc');
    expect(s.exporter.logs_enabled).toBe(false);
    expect(normalizeOtelSettings({ exporter: { protocol: 'carrier-pigeon' } }).exporter.protocol).toBe('http/json');
  });

  it('logs payload carries severity, trace ids and zero secret-shaped attributes', () => {
    const payload = otlpLogsPayload([span], OTEL_DEFAULTS) as { resourceLogs: { scopeLogs: { logRecords: Record<string, unknown>[] }[] }[] };
    const rec = payload.resourceLogs[0]!.scopeLogs[0]!.logRecords[0]!;
    expect(rec.severityText).toBe('ERROR');
    expect(rec.traceId).toBe(span.trace_id);
    expect(JSON.stringify(payload)).not.toMatch(/authorization|secret|token/i);
  });

  it('grpc encoders produce framed protobuf naming the service and span', () => {
    const traces = encodeOtlpGrpcTraces([span], OTEL_DEFAULTS);
    expect(traces.includes(Buffer.from('GET /sites'))).toBe(true);
    expect(traces.includes(Buffer.from('sham-api'))).toBe(true);
    const framed = grpcFrame(traces);
    expect(framed[0]).toBe(0);
    expect(framed.readUInt32BE(1)).toBe(traces.length);
    const metrics = encodeOtlpGrpcMetrics([{ name: 'GET /sites', rate_total: 3, errors_total: 1, error_ratio: 1 / 3, duration_sum_ms: 30, duration_avg_ms: 10, duration_p95_ms: 12, buckets: [{ le_ms: 10, count: 2 }, { le_ms: null, count: 3 }] }], OTEL_DEFAULTS, 1767225600000);
    expect(metrics.includes(Buffer.from('sham.operation.requests'))).toBe(true);
    const logs = encodeOtlpGrpcLogs([span], OTEL_DEFAULTS);
    expect(logs.includes(Buffer.from('ERROR'))).toBe(true);
  });

  it('fingerprint changes with endpoint/protocol but never contains the secret', () => {
    const a = exporterFingerprint(OTEL_DEFAULTS);
    const changed = normalizeOtelSettings({ exporter: { endpoint: 'https://collector:4317', protocol: 'grpc' } });
    expect(exporterFingerprint(changed)).not.toBe(a);
    expect(exporterFingerprint(changed)).toMatch(/^[0-9a-f]{32}$/);
  });

  it('grpc status parsing reads trailers', () => {
    expect(parseGrpcStatus({ 'grpc-status': '0' })).toBe(0);
    expect(parseGrpcStatus({ 'grpc-status': '14', 'grpc-message': 'unavailable' })).toBe(14);
    expect(parseGrpcStatus({})).toBeNull();
  });
});
