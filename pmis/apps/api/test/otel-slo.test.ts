import { afterEach, describe, expect, it } from 'vitest';
import {
  OTEL_DEFAULTS, RedRegistry, currentTrace, evaluateSlo, formatTraceparent,
  exporterMayReceiveSecret, isSloEcho, normalizeOtelSettings,
  otelReadiness, otlpExportRetryBackoffSeconds, otlpExportRetryDedupeKey, otlpMetricsPayload,
  otlpTracePayload, outgoingTraceparent, parseTraceparent, sampledByRate,
  safeExporterEndpoint, setOtelRuntime,
  withSpan,
  type SpanRecord,
} from '../src/observability/otel';
import { isAlwaysBlockedAddress, resolvePinnedUrl } from '../src/common/pinned-https';

const enabled = (over: Record<string, unknown> = {}) => normalizeOtelSettings({
  ...OTEL_DEFAULTS, enabled: true, sample_rate_percent: 100, ...over,
});

afterEach(() => setOtelRuntime(OTEL_DEFAULTS, null));

describe('item 79 settings: feature flag OFF by default, readiness gate', () => {
  it('ships disabled with the full SLO defaults', () => {
    expect(OTEL_DEFAULTS.enabled).toBe(false);
    expect(OTEL_DEFAULTS.exporter.enabled).toBe(false);
    expect(OTEL_DEFAULTS.slo.availability_target_percent).toBe(99.9);
    expect(normalizeOtelSettings(null)).toEqual(OTEL_DEFAULTS);
    expect(normalizeOtelSettings({ enabled: 'yes', sample_rate_percent: 999 }).enabled).toBe(false);
    expect(normalizeOtelSettings({ sample_rate_percent: 999 }).sample_rate_percent).toBe(100);
  });

  it('refuses readiness for an exporter without endpoint or inverted burn thresholds', () => {
    expect(otelReadiness(enabled()).ready).toBe(true);
    const noEndpoint = enabled({ exporter: { ...OTEL_DEFAULTS.exporter, enabled: true, endpoint: '' } });
    expect(otelReadiness(noEndpoint).problems).toContain('exporter_enabled_without_endpoint');
    const inverted = enabled({ slo: { ...OTEL_DEFAULTS.slo, burn_warning_threshold: 5, burn_breach_threshold: 2 } });
    expect(otelReadiness(inverted).problems).toContain('burn_breach_below_warning');
  });

  it('refuses metadata/link-local/credential exporter endpoints, keeps on-prem collectors', () => {
    expect(safeExporterEndpoint('http://169.254.169.254/latest')).toBe('');
    expect(safeExporterEndpoint('http://metadata.google.internal/')).toBe('');
    expect(safeExporterEndpoint('https://user:pass@collector.example.com:4318')).toBe('');
    expect(safeExporterEndpoint('https://collector.example.com:4318?x=1')).toBe('');
    expect(safeExporterEndpoint('http://localhost:4318/')).toBe('http://localhost:4318');
    expect(safeExporterEndpoint('http://10.0.0.5:4318')).toBe('http://10.0.0.5:4318');
    const onPrem = enabled({ exporter: { ...OTEL_DEFAULTS.exporter, enabled: true, endpoint: 'http://10.0.0.5:4318/' } });
    expect(onPrem.exporter.endpoint).toBe('http://10.0.0.5:4318');
    // Private collectors need the explicit Settings opt-in (item 39).
    expect(otelReadiness(onPrem).problems).toContain('exporter_private_endpoint_not_allowed');
    const allowed = enabled({ exporter: { ...OTEL_DEFAULTS.exporter, enabled: true,
      endpoint: 'http://10.0.0.5:4318/', allow_private_endpoint: true } });
    expect(otelReadiness(allowed)).toEqual({ ready: true, problems: [] });
    expect(OTEL_DEFAULTS.exporter.allow_private_endpoint).toBe(false);
    expect(OTEL_DEFAULTS.exporter.max_attempts).toBe(5);
    const unsafe = enabled({ exporter: { ...OTEL_DEFAULTS.exporter, enabled: true, endpoint: 'http://169.254.169.254' } });
    expect(otelReadiness(unsafe).problems).toContain('exporter_enabled_without_endpoint');
    expect(exporterMayReceiveSecret('https://collector.example.com:4318')).toBe(true);
    expect(exporterMayReceiveSecret('http://localhost:4318')).toBe(true);
    expect(exporterMayReceiveSecret('http://10.0.0.5:4318')).toBe(false);
  });
});

describe('item 39 pinned exporter SSRF profile', () => {
  it('refuses private targets by default, pins them only with the opt-in, metadata never', async () => {
    expect('error' in await resolvePinnedUrl('http://127.0.0.1:4318/v1/traces', { allowHttp: true })).toBe(true);
    const pinned = await resolvePinnedUrl('http://127.0.0.1:4318/v1/traces',
      { allowHttp: true, allowPrivate: true });
    expect('target' in pinned && pinned.target.addresses).toEqual([{ address: '127.0.0.1', family: 4 }]);
    expect('error' in await resolvePinnedUrl('http://169.254.169.254/latest',
      { allowHttp: true, allowPrivate: true })).toBe(true);
    expect('error' in await resolvePinnedUrl('https://[fd00:ec2::254]/',
      { allowPrivate: true })).toBe(true);
    expect(isAlwaysBlockedAddress('::ffff:169.254.169.254')).toBe(true);
    expect(isAlwaysBlockedAddress('10.0.0.5')).toBe(false);
  });
});

describe('item 79 W3C trace context', () => {
  it('parses and formats traceparent, rejecting malformed and zero ids', () => {
    const tp = parseTraceparent('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
    expect(tp).toEqual({ traceId: '4bf92f3577b34da6a3ce929d0e0e4736', spanId: '00f067aa0ba902b7', sampled: true });
    expect(formatTraceparent(tp!.traceId, tp!.spanId, tp!.sampled))
      .toBe('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
    expect(parseTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01')).toBeNull();
    expect(parseTraceparent('garbage')).toBeNull();
    expect(parseTraceparent(undefined)).toBeNull();
  });

  it('head sampling is deterministic per trace id', () => {
    const id = '4bf92f3577b34da6a3ce929d0e0e4736';
    expect(sampledByRate(id, 0)).toBe(false);
    expect(sampledByRate(id, 100)).toBe(true);
    expect(sampledByRate(id, 50)).toBe(sampledByRate(id, 50));
  });
});

describe('item 79 acceptance: one trace request -> DB -> queue -> connector', () => {
  it('links trace_id, request_id, job_run, connector and dlq item end to end', async () => {
    const spans: SpanRecord[] = [];
    setOtelRuntime(enabled(), (batch) => spans.push(...batch));

    // The request: server span, a DB child span, and a queue enqueue that
    // carries the context to the worker in the job payload.
    let carried: string | null = null;
    await withSpan('HTTP POST /sites/:id/tasks', {
      kind: 'server', requestId: 'req-79',
      links: [{ kind: 'request', id: 'req-79' }],
      attributes: { 'http.request.method': 'POST', 'http.route': '/sites/:id/tasks' },
    }, async () => {
      await withSpan('db siteTask.create', { kind: 'client' }, async () => 'row');
      await withSpan('queue enqueue report.render', { kind: 'producer' }, async () => {
        carried = outgoingTraceparent();
      });
    });
    expect(carried).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);

    // The worker resumes the same trace as a remote parent, then the
    // connector send nests under the queue span.
    await withSpan('queue process report.render', {
      kind: 'consumer', remoteParent: parseTraceparent(carried),
      requestId: 'req-79', jobRunId: 'job-79',
      links: [{ kind: 'job_run', id: 'job-79' }],
    }, async () => {
      await withSpan('connector send webhook:dest-1', {
        kind: 'client', connectorKey: 'webhook:dest-1', dlqItemId: 'dlq-79',
        links: [{ kind: 'connector', id: 'webhook:dest-1' }, { kind: 'dlq_item', id: 'dlq-79' }],
      }, async () => 'sent');
    });

    expect(spans.map((s) => s.name)).toEqual([
      'db siteTask.create', 'queue enqueue report.render', 'HTTP POST /sites/:id/tasks',
      'connector send webhook:dest-1', 'queue process report.render',
    ]);
    const traceIds = new Set(spans.map((s) => s.trace_id));
    expect(traceIds.size).toBe(1);
    const byName = new Map(spans.map((s) => [s.name, s]));
    const root = byName.get('HTTP POST /sites/:id/tasks')!;
    expect(root.request_id).toBe('req-79');
    expect(byName.get('db siteTask.create')!.parent_span_id).toBe(root.span_id);
    const process = byName.get('queue process report.render')!;
    expect(process.parent_span_id).toBe(byName.get('queue enqueue report.render')!.span_id);
    expect(process.job_run_id).toBe('job-79');
    const connector = byName.get('connector send webhook:dest-1')!;
    expect(connector.parent_span_id).toBe(process.span_id);
    expect(connector.connector_key).toBe('webhook:dest-1');
    expect(connector.dlq_item_id).toBe('dlq-79');
    expect(connector.links).toContainEqual({ kind: 'dlq_item', id: 'dlq-79' });

    // OTLP export shape carries the same correlation attributes.
    const payload = otlpTracePayload(spans, enabled()) as {
      resourceSpans: { scopeSpans: { spans: { traceId: string; attributes: { key: string }[] }[] }[] }[];
    };
    const otlpSpans = payload.resourceSpans[0]!.scopeSpans[0]!.spans;
    expect(otlpSpans).toHaveLength(5);
    expect(otlpSpans[0]!.traceId).toBe(root.trace_id);
    expect(otlpSpans.flatMap((s) => s.attributes.map((a) => a.key)))
      .toContain('app.request_id');
  });

  it('is an exact pass-through while the flag is OFF', async () => {
    const spans: SpanRecord[] = [];
    setOtelRuntime(OTEL_DEFAULTS, (batch) => spans.push(...batch));
    const out = await withSpan('HTTP GET /health', { kind: 'server' }, async () => {
      expect(currentTrace()).toBeNull();
      expect(outgoingTraceparent()).toBeNull();
      return 42;
    });
    expect(out).toBe(42);
    expect(spans).toHaveLength(0);
  });

  it('tail-samples an error trace even at a 0% head rate', async () => {
    const spans: SpanRecord[] = [];
    setOtelRuntime(enabled({ sample_rate_percent: 0, tail_sample_errors: true }),
      (batch) => spans.push(...batch));
    await expect(withSpan('HTTP GET /boom', { kind: 'server' }, async () => {
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(spans).toHaveLength(1);
    expect(spans[0]!.status).toBe('error');
  });
});

describe('item 79 RED metrics', () => {
  it('records rate, errors and duration buckets with a p95', () => {
    const reg = new RedRegistry();
    for (let i = 0; i < 20; i++) reg.record('http GET /sites', 10 + i, i === 0);
    const [snap] = reg.snapshot();
    expect(snap!.rate_total).toBe(20);
    expect(snap!.errors_total).toBe(1);
    expect(snap!.error_ratio).toBeCloseTo(0.05);
    expect(snap!.duration_p95_ms).toBe(28);
    expect(snap!.buckets.at(-1)!.count).toBe(20);
    const metrics = otlpMetricsPayload(reg.snapshot(), enabled(), 1_700_000_000_000) as {
      resourceMetrics: { scopeMetrics: { metrics: { name: string }[] }[] }[];
    };
    expect(metrics.resourceMetrics[0]!.scopeMetrics[0]!.metrics.map((m) => m.name))
      .toEqual(['app.operation.requests', 'app.operation.errors', 'app.operation.duration']);
  });
});

describe('item 79 acceptance: SLO burn-rate breach alert', () => {
  const slo = OTEL_DEFAULTS.slo;
  const obs = (fastGood: number, fastTotal: number, slowGood: number, slowTotal: number) => ({
    key: 'availability' as const, target_percent: 99.9,
    fast: { good: fastGood, total: fastTotal },
    slow: { good: slowGood, total: slowTotal },
    value: slowTotal ? (100 * slowGood) / slowTotal : null,
  });

  it('breaches when fast and slow windows both burn past the thresholds', () => {
    // 5% errors against a 0.1% budget = burn rate 50 in both windows.
    const ev = evaluateSlo(obs(950, 1000, 5700, 6000), slo);
    expect(ev.state).toBe('breached');
    expect(ev.burn_rate_fast).toBeCloseTo(50);
    expect(ev.burn_rate_slow).toBeCloseTo(50);
  });

  it('warns on a fast-only burn and stays quiet below min samples', () => {
    const warn = evaluateSlo(obs(990, 1000, 5999, 6000), slo);
    expect(warn.state).toBe('warning');
    const quiet = evaluateSlo(obs(0, 2, 0, 2), slo);
    expect(quiet.state).toBe('insufficient_data');
  });

  it('healthy traffic is ok with burn below 1', () => {
    const ev = evaluateSlo(obs(1000, 1000, 6000, 6000), slo);
    expect(ev.state).toBe('ok');
    expect(ev.burn_rate_fast).toBe(0);
  });

  it('the echo guard refuses slo.* origins', () => {
    expect(isSloEcho('slo', 'slo.breached')).toBe(true);
    expect(isSloEcho('register', 'slo.breached')).toBe(true);
    expect(isSloEcho('register', 'record_changed')).toBe(false);
  });
});

describe('item 79 OTLP export retry on the one automation outbox', () => {
  it('dedupes one failed batch by its exact bodies, within the outbox key bound', () => {
    const key = otlpExportRetryDedupeKey('traces-a', 'metrics-a', 'logs-a');
    expect(key).toMatch(/^otel-export:[0-9a-f]{64}$/);
    expect(key.length).toBeLessThanOrEqual(200);
    expect(otlpExportRetryDedupeKey('traces-a', 'metrics-a', 'logs-a')).toBe(key);
    expect(otlpExportRetryDedupeKey('traces-b', 'metrics-a', 'logs-a')).not.toBe(key);
    expect(otlpExportRetryDedupeKey('traces-a', 'metrics-a')).not.toBe(key);
  });

  it('backs off exponentially from one minute, capped at one hour', () => {
    expect(otlpExportRetryBackoffSeconds(1)).toBe(60);
    expect(otlpExportRetryBackoffSeconds(2)).toBe(120);
    expect(otlpExportRetryBackoffSeconds(3)).toBe(240);
    expect(otlpExportRetryBackoffSeconds(20)).toBe(3600);
    expect(otlpExportRetryBackoffSeconds(0)).toBe(60);
  });
});
