/**
 * OTLP/gRPC export (package 40): the same spans, RED metrics and log records
 * as the OTLP/HTTP JSON exporter, encoded as protobuf and sent over HTTP/2
 * to the collector's gRPC port (4317 by convention). No new dependency: the
 * wire format is the public opentelemetry-proto contract, encoded here, and
 * the connection is pinned to the addresses resolvePinnedUrl validated
 * (SSRF / DNS-rebinding defence identical to the HTTP exporter; TLS SNI and
 * certificate hostname stay the configured host). Payloads carry status
 * words and safe labels only — zero secrets.
 */
import { connect as http2Connect } from 'node:http2';
import { connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { ResolvedWebhookUrl } from '../common/pinned-https';
import type { OtelSettings, RedSnapshot, SpanRecord } from '../common/otel-trace';
import { applyFieldMap, RED_BUCKETS_MS } from '../common/otel-trace';

/* ---------------- protobuf wire encoding ---------------- */

function varint(value: number | bigint): Buffer {
  let v = BigInt(value);
  const bytes: number[] = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    bytes.push(b);
  } while (v > 0n);
  return Buffer.from(bytes);
}
const tag = (field: number, wire: number): Buffer => varint((field << 3) | wire);
const lenField = (field: number, data: Buffer): Buffer =>
  Buffer.concat([tag(field, 2), varint(data.length), data]);
const strField = (field: number, value: string): Buffer => lenField(field, Buffer.from(value, 'utf8'));
const varField = (field: number, value: number | bigint): Buffer =>
  Buffer.concat([tag(field, 0), varint(value)]);
function fixed64Field(field: number, value: bigint): Buffer {
  const b = Buffer.alloc(9);
  b[0] = (field << 3) | 1;
  b.writeBigUInt64LE(value, 1);
  return b;
}
function doubleField(field: number, value: number): Buffer {
  const b = Buffer.alloc(9);
  b[0] = (field << 3) | 1;
  b.writeDoubleLE(value, 1);
  return b;
}

function anyValue(v: string | number | boolean): Buffer {
  if (typeof v === 'string') return strField(1, v);
  if (typeof v === 'boolean') return varField(2, v ? 1 : 0);
  if (Number.isInteger(v)) return varField(3, BigInt(v) & ((1n << 64n) - 1n));
  return doubleField(4, v);
}
const keyValue = (k: string, v: string | number | boolean): Buffer =>
  Buffer.concat([strField(1, k), lenField(2, anyValue(v))]);
function attributes(attrs: Record<string, string | number | boolean>): Buffer[] {
  return Object.entries(attrs).map(([k, v]) => lenField(1, keyValue(k, v)));
}
function attributesAt(field: number, attrs: Record<string, string | number | boolean>): Buffer[] {
  return Object.entries(attrs).map(([k, v]) => lenField(field, keyValue(k, v)));
}
function resource(settings: OtelSettings): Buffer {
  return lenField(1, Buffer.concat(attributes({
    'service.name': settings.service_name,
    'deployment.environment.name': settings.environment,
    'telemetry.sdk.name': 'app-otel',
    'telemetry.sdk.language': 'nodejs',
  })));
}
const scope = (): Buffer => lenField(1, Buffer.concat([strField(1, 'app.observability'), strField(2, '1.0.0')]));
const nanoOf = (ms: number): bigint => BigInt(Math.round(ms)) * 1_000_000n;

const SPAN_KIND: Record<SpanRecord['kind'], number> = { internal: 1, server: 2, client: 3, producer: 4, consumer: 5 };

function encodeSpan(s: SpanRecord, settings: OtelSettings): Buffer {
  const parts: Buffer[] = [
    lenField(2, Buffer.from(s.trace_id, 'hex')),
    lenField(3, Buffer.from(s.span_id, 'hex')),
  ];
  if (s.parent_span_id) parts.push(lenField(5, Buffer.from(s.parent_span_id, 'hex')));
  parts.push(strField(6, s.name), varField(7, SPAN_KIND[s.kind]));
  parts.push(fixed64Field(8, nanoOf(s.start_unix_ms)));
  parts.push(fixed64Field(9, nanoOf(s.start_unix_ms) + BigInt(Math.round(s.duration_ms * 1_000_000))));
  parts.push(...attributesAt(10, applyFieldMap({
    ...s.attributes,
    ...(s.request_id ? { 'app.request_id': s.request_id } : {}),
    ...(s.job_run_id ? { 'app.job_run_id': s.job_run_id } : {}),
    ...(s.connector_key ? { 'app.connector_key': s.connector_key } : {}),
    ...(s.dlq_item_id ? { 'app.dlq_item_id': s.dlq_item_id } : {}),
  }, settings.field_map ?? {})));
  parts.push(lenField(15, varField(3, s.status === 'error' ? 2 : s.status === 'ok' ? 1 : 0)));
  return Buffer.concat(parts);
}

/** ExportTraceServiceRequest protobuf. */
export function encodeOtlpGrpcTraces(spans: SpanRecord[], settings: OtelSettings): Buffer {
  const scopeSpans = Buffer.concat([
    scope(),
    ...spans.map((s) => lenField(2, encodeSpan(s, settings))),
  ]);
  const resourceSpans = Buffer.concat([resource(settings), lenField(2, scopeSpans)]);
  return lenField(1, resourceSpans);
}

function numberPoint(name: string, value: number, nano: bigint): Buffer {
  return Buffer.concat([
    ...attributesAt(2, { 'app.operation': name }),
    fixed64Field(3, nano), fixed64Field(4, nano),
    // as_int is sfixed64 field 7
    (() => { const b = Buffer.alloc(9); b[0] = (7 << 3) | 1; b.writeBigInt64LE(BigInt(Math.round(value)), 1); return b; })(),
  ]);
}

/** ExportMetricsServiceRequest protobuf: RED counters + duration histogram. */
export function encodeOtlpGrpcMetrics(snapshot: RedSnapshot[], settings: OtelSettings, nowMs: number): Buffer {
  const nano = nanoOf(nowMs);
  const sumMetric = (name: string, unit: string, pick: (r: RedSnapshot) => number): Buffer => {
    const sum = Buffer.concat([
      ...snapshot.map((r) => lenField(1, numberPoint(r.name, pick(r), nano))),
      varField(2, 2), varField(3, 1),
    ]);
    return Buffer.concat([strField(1, name), strField(3, unit), lenField(7, sum)]);
  };
  const histogramPoints = snapshot.map((r) => {
    const counts = r.buckets.map((b, i) => BigInt(b.count - (i ? r.buckets[i - 1]!.count : 0)));
    const packedCounts = Buffer.concat(counts.map((c) => {
      const b = Buffer.alloc(8); b.writeBigUInt64LE(c); return b;
    }));
    const packedBounds = Buffer.concat(RED_BUCKETS_MS.map((bound) => {
      const b = Buffer.alloc(8); b.writeDoubleLE(bound); return b;
    }));
    return lenField(1, Buffer.concat([
      ...attributesAt(2, { 'app.operation': r.name }),
      fixed64Field(3, nano), fixed64Field(4, nano),
      fixed64Field(5, BigInt(r.rate_total)),
      doubleField(6, r.duration_sum_ms),
      lenField(7, packedCounts),
      lenField(8, packedBounds),
    ]));
  });
  const histogram = Buffer.concat([
    strField(1, 'app.operation.duration'), strField(3, 'ms'),
    lenField(9, Buffer.concat([...histogramPoints, varField(2, 2)])),
  ]);
  const scopeMetrics = Buffer.concat([
    scope(),
    lenField(2, sumMetric('app.operation.requests', '{request}', (r) => r.rate_total)),
    lenField(2, sumMetric('app.operation.errors', '{error}', (r) => r.errors_total)),
    lenField(2, histogram),
  ]);
  const resourceMetrics = Buffer.concat([resource(settings), lenField(2, scopeMetrics)]);
  return lenField(1, resourceMetrics);
}

/** ExportLogsServiceRequest protobuf: one record per span outcome, zero secrets. */
export function encodeOtlpGrpcLogs(spans: SpanRecord[], settings: OtelSettings): Buffer {
  const records = spans.map((s) => lenField(2, Buffer.concat([
    fixed64Field(2, nanoOf(s.start_unix_ms) + BigInt(Math.round(s.duration_ms * 1_000_000))),
    varField(3, s.status === 'error' ? 17 : 9),
    strField(5, s.status === 'error' ? 'ERROR' : 'INFO'),
    lenField(6, anyValue(`${s.name} ${s.status}`)),
    ...attributesAt(7, applyFieldMap({
      ...s.attributes,
      'app.span.kind': s.kind,
      ...(s.request_id ? { 'app.request_id': s.request_id } : {}),
      ...(s.connector_key ? { 'app.connector_key': s.connector_key } : {}),
    }, settings.field_map ?? {})),
    lenField(9, Buffer.from(s.trace_id, 'hex')),
    lenField(10, Buffer.from(s.span_id, 'hex')),
    fixed64Field(12, nanoOf(s.start_unix_ms)),
  ])));
  const scopeLogs = Buffer.concat([scope(), ...records]);
  const resourceLogs = Buffer.concat([resource(settings), lenField(2, scopeLogs)]);
  return lenField(1, resourceLogs);
}

/* ---------------- gRPC framing + pinned HTTP/2 client ---------------- */

/** One gRPC length-prefixed message (uncompressed). */
export function grpcFrame(message: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head[0] = 0;
  head.writeUInt32BE(message.length, 1);
  return Buffer.concat([head, message]);
}

export function parseGrpcStatus(headers: Record<string, string | string[] | undefined>): number | null {
  const raw = headers['grpc-status'];
  const text = Array.isArray(raw) ? raw[0] : raw;
  if (text === undefined || !/^\d{1,3}$/.test(text.trim())) return null;
  return Number(text.trim());
}

export const OTLP_GRPC_PATHS = {
  traces: '/opentelemetry.proto.collector.trace.v1.TraceService/Export',
  metrics: '/opentelemetry.proto.collector.metrics.v1.MetricsService/Export',
  logs: '/opentelemetry.proto.collector.logs.v1.LogsService/Export',
} as const;

/**
 * POST one framed OTLP/gRPC message to a pinned target. The socket connects
 * only to a validated address; SNI/certificate hostname remain the
 * configured host. Resolves with the gRPC status (0 = OK); rejects on
 * transport failure so the automation-outbox retry/dead-letter path owns the batch.
 */
export function exportOtlpGrpc(
  target: ResolvedWebhookUrl,
  kind: keyof typeof OTLP_GRPC_PATHS,
  message: Buffer,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<number> {
  const { url, host, addresses } = target;
  const address = addresses[0];
  if (!address) return Promise.reject(new Error('OTLP gRPC target has no validated address'));
  const port = url.port ? Number(url.port) : 4317;
  const authority = `${url.protocol}//${host}:${port}`;
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => { if (!settled) { settled = true; fn(); } };
    const session = http2Connect(authority, {
      createConnection: () => url.protocol === 'https:'
        ? tlsConnect({ host: address.address, port, servername: host, ALPNProtocols: ['h2'] })
        : netConnect({ host: address.address, port }),
    });
    const timer = setTimeout(() => {
      done(() => { session.destroy(); reject(new Error('OTLP gRPC export timed out')); });
    }, timeoutMs);
    timer.unref();
    session.on('error', (e) => done(() => { clearTimeout(timer); reject(e); }));
    const req = session.request({
      ':method': 'POST',
      ':path': OTLP_GRPC_PATHS[kind],
      'content-type': 'application/grpc',
      te: 'trailers',
      ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
    });
    let status: number | null = null;
    req.on('response', (h) => { status = parseGrpcStatus(h as Record<string, string>) ?? status; });
    req.on('trailers', (h) => { status = parseGrpcStatus(h as Record<string, string>) ?? status; });
    req.on('data', () => { /* partial-success body is discarded, never logged */ });
    req.on('error', (e) => done(() => { clearTimeout(timer); session.close(); reject(e); }));
    req.on('end', () => done(() => {
      clearTimeout(timer);
      session.close();
      if (status === null) reject(new Error('OTLP gRPC collector sent no grpc-status'));
      else resolve(status);
    }));
    req.end(grpcFrame(message));
  });
}
