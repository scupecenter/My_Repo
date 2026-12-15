import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import { guard, problem } from './handlers';

/**
 * AI record reader mock (contracts 0.15.9586/0.15.9587): GET /ai/records/{kind}/{id} and POST /ai/records/list|open|aggregate (the multi-record path, capped per call from Settings ai.reader). The real server reads the record as the
 * caller behind the `ai` right and the kind's `ai_read.<scope>` scope (9592), with row security and masked fields
 * applied and a hidden record answering 404; the mock answers one synthetic record of the asked kind so the web
 * consumer can be exercised offline. An unknown kind is a 422, as on the server.
 */
const KINDS = ['register-record', 'task', 'document', 'company', 'warehouse-item'] as const;

export const aiHandlers = [
  http.get(`${B}/ai/records/:kind/:id`, ({ params }) => {
    const denied = guard();
    if (denied) return denied;
    const kind = String(params.kind);
    const id = String(params.id);
    if (!(KINDS as readonly string[]).includes(kind)) return problem(422, 'validation_failed', 'Validation failed');
    return HttpResponse.json({
      kind,
      id,
      display: `Mock ${kind}`,
      fields: [
        { code: 'name', value: `Mock ${kind}` },
        { code: 'state', value: 'open' },
      ],
    });
  }),

  http.post(`${B}/ai/records/list`, async ({ request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as { kind: string; q?: string; cursor?: number; limit?: number };
    if (!(KINDS as readonly string[]).includes(b.kind)) return problem(422, 'validation_failed', 'Validation failed');
    const cap = 20;
    const all = [{ id: '00000000-0000-4000-8000-000000000001', display: `Mock ${b.kind}` }]
      .filter((x) => !b.q || x.display.toLowerCase().includes(b.q.toLowerCase()));
    const take = Math.max(1, Math.min(b.limit ?? cap, cap));
    const skip = Math.max(0, b.cursor ?? 0);
    const items = all.slice(skip, skip + take);
    return HttpResponse.json({ kind: b.kind, items, total: all.length, next_cursor: skip + items.length < all.length ? skip + items.length : null, max_records: cap, citation: { value: 1, unit: 'records', metric: 'ai.record_count', metric_version: 'v1', definition: 'mock', source: 'mock', filters: {}, as_of: new Date().toISOString(), record_count: 1, formula: 'count', query_id: 'mock', drilldown: '/ai/records/aggregate' }, query_plan: { intent: 'mock', metric: 'ai.record_count', metric_version: 'v1', entities: [], joins: [], grain: 'one kind', filters: {}, aggregations: [], order: 'stable', limit: 20, estimated_rows: 1, estimated_cost: 0, requires_confirmation: false, explanation: 'mock' } });
  }),
  http.post(`${B}/ai/records/open`, async ({ request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as { items: { kind: string; id: string }[] };
    const cap = 20;
    if (b.items.length > cap) return problem(422, 'validation_failed', `One call opens at most ${cap} records.`);
    const records = b.items
      .filter((it) => (KINDS as readonly string[]).includes(it.kind))
      .map((it) => ({ kind: it.kind, id: it.id, display: `Mock ${it.kind}`, fields: [{ code: 'name', value: `Mock ${it.kind}` }] }));
    return HttpResponse.json({ records, max_records: cap, citation: { value: 1, unit: 'records', metric: 'ai.record_count', metric_version: 'v1', definition: 'mock', source: 'mock', filters: {}, as_of: new Date().toISOString(), record_count: 1, formula: 'count', query_id: 'mock', drilldown: '/ai/records/aggregate' }, query_plan: { intent: 'mock', metric: 'ai.record_count', metric_version: 'v1', entities: [], joins: [], grain: 'one kind', filters: {}, aggregations: [], order: 'stable', limit: 20, estimated_rows: 1, estimated_cost: 0, requires_confirmation: false, explanation: 'mock' } });
  }),
  http.post(`${B}/ai/records/aggregate`, async ({ request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as { kind: string; q?: string };
    if (!(KINDS as readonly string[]).includes(b.kind)) return problem(422, 'validation_failed', 'Validation failed');
    return HttpResponse.json({ kind: b.kind, total: b.q && !`mock ${b.kind}`.includes(b.q.toLowerCase()) ? 0 : 1, max_records: 20, citation: { value: 1, unit: 'records', metric: 'ai.record_count', metric_version: 'v1', definition: 'mock', source: 'mock', filters: {}, as_of: new Date().toISOString(), record_count: 1, formula: 'count', query_id: 'mock', drilldown: '/ai/records/aggregate' }, query_plan: { intent: 'mock', metric: 'ai.record_count', metric_version: 'v1', entities: [], joins: [], grain: 'one kind', filters: {}, aggregations: [], order: 'stable', limit: 20, estimated_rows: 1, estimated_cost: 0, requires_confirmation: false, explanation: 'mock' } });
  }),

  http.get(`${B}/ai/ask/availability`, () => {
    const denied = guard();
    if (denied) return denied;
    return HttpResponse.json({ available: true });
  }),
  http.post(`${B}/ai/ask/connect-thread`, async ({ request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as { question: string };
    return HttpResponse.json({ answer: `Mock answer to: ${b.question}`, sources: [] });
  }),
  http.post(`${B}/ai/feedback`, async () => {
    const denied = guard();
    if (denied) return denied;
    return HttpResponse.json({ ok: true, summary: { total: 1, up: 1, down: 0, positive_rate: 1, enough: false } });
  }),
  http.post(`${B}/settings/ai/test`, async ({ request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as { provider: string };
    return HttpResponse.json({ ok: true, provider: b.provider, style: 'openai_compatible', model: 'mock', ms: 1 });
  }),
  http.get(`${B}/settings/ai/platform`, () => {
    const denied = guard();
    if (denied) return denied;
    return HttpResponse.json({ max_records: 20, platform: { enabled: false }, version: 1, can_edit: true, status: { enabled: false, tools: [], metrics: [] } });
  }),
  http.put(`${B}/settings/ai/platform`, async ({ request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as { platform: Record<string, unknown> };
    return HttpResponse.json({ max_records: 20, platform: b.platform, version: 2, can_edit: true, status: { enabled: b.platform.enabled === true, tools: [], metrics: [] } });
  }),
  http.post(`${B}/settings/ai/platform/simulate`, async () => {
    const denied = guard();
    if (denied) return denied;
    return HttpResponse.json({ gate: { allowed: true }, plan: null, drift: null, incident: null });
  }),
];
