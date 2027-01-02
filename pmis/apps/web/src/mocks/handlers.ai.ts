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


/**
 * Governed AI actions mock: proposals with the unified card fields, confirm /
 * edit / reject / undo echoing the decided proposal, the admin/reviewer log,
 * and the governance settings (off by default, TTL 24h, undo 60m). Stateless:
 * the card keeps the returned proposal, so no reset hook is needed. The real
 * server enforces ai.actions.enabled, the per-capability mode, the
 * low+reversible auto-allowlist, caps, expiry, idempotency and the undo
 * window; the mock only shapes the contract for the web consumer.
 */
const aiActionProposal = (over: Record<string, unknown> = {}) => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  title: 'Classify ticket category',
  capability: 'ticket.classify',
  risk: 'low',
  status: 'proposed',
  mode: 'confirm',
  project_id: '00000000-0000-4000-8000-0000000000b1',
  source_record: { entity: 'issues', id: 'task-1', display: 'Task T-1', href: '/tasks/task-1' },
  citations: [{ entity: 'issues', id: 'task-1', display: 'Task T-1', href: '/tasks/task-1' }],
  changes: [{ field: 'category', label: 'Category', before: 'general', after: 'rf' }],
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
  reversible: true,
  undo_window_minutes: 60,
  ...over,
});
const aiActionsSettings = (over: Record<string, unknown> = {}) => ({
  enabled: false,
  modes: {
    'ticket.classify': 'confirm', 'record.add_tag': 'propose',
    'draft.save_internal': 'propose', 'reminder.create_self': 'propose',
    'task.create_draft': 'propose', 'change_control.create_draft': 'propose',
    'change_control.impact_evaluation': 'propose', 'change_control.risk_review': 'propose',
    'change_control.governance_memo': 'propose',
    'meeting.extract_action_items': 'propose', 'notification.send_internal_draft': 'propose', 'media.export_proposal': 'propose',
  },
  auto_allowlist: [],
  caps: { per_user_daily: 20, global_daily: 50, per_project_daily: 100 },
  proposal_ttl_hours: 24,
  undo_window_minutes: 60,
  capabilities: [
    { key: 'ticket.classify', label: 'ticket.classify', risk: 'low', reversible: true },
    { key: 'record.add_tag', label: 'record.add_tag', risk: 'low', reversible: true },
    { key: 'draft.save_internal', label: 'draft.save_internal', risk: 'low', reversible: true },
    { key: 'reminder.create_self', label: 'reminder.create_self', risk: 'low', reversible: true },
    { key: 'task.create_draft', label: 'task.create_draft', risk: 'medium', reversible: true },
    { key: 'change_control.create_draft', label: 'change_control.create_draft', risk: 'medium', reversible: true },
    { key: 'change_control.impact_evaluation', label: 'Impact Evaluation', risk: 'medium', reversible: false, can_execute: false, proposal_only: true },
    { key: 'change_control.risk_review', label: 'Risk Review', risk: 'medium', reversible: false, can_execute: false, proposal_only: true },
    { key: 'change_control.governance_memo', label: 'Governance Memo', risk: 'medium', reversible: false, can_execute: false, proposal_only: true },
    { key: 'meeting.extract_action_items', label: 'meeting.extract_action_items', risk: 'medium', reversible: true },
    { key: 'media.export_proposal', label: 'Media Export Proposal', risk: 'medium', reversible: false, can_execute: false, proposal_only: true },
    { key: 'notification.send_internal_draft', label: 'notification.send_internal_draft', risk: 'medium', reversible: true },
  ],
  ...over,
});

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
  http.get(`${B}/ai/actions/proposals`, () => {
    const denied = guard();
    if (denied) return denied;
    return HttpResponse.json({ items: [aiActionProposal(), aiActionProposal({
      // Items 170-172: hard proposal-only, no Approve & Execute on the card.
      id: '00000000-0000-4000-8000-0000000000a2',
      title: 'Impact Evaluation: schedule and cost',
      capability: 'change_control.impact_evaluation',
      risk: 'medium', mode: 'propose', reversible: false,
      can_execute: false, proposal_only: true,
      source_record: { entity: 'change_control', id: 'cc-1', display: 'Change CC-1' },
      citations: [{ entity: 'change_control', id: 'cc-1', display: 'Change CC-1' }],
      changes: [{ field: 'summary', label: 'Summary', before: null, after: 'Schedule +5d per CPM.' }],
    })], enabled: true, can_view_log: true });
  }),
  http.post(`${B}/ai/actions/proposals/:id/confirm`, async ({ params, request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as { idempotency_key?: string };
    if (!b.idempotency_key) return problem(422, 'validation_failed', 'Validation failed');
    const now = new Date();
    return HttpResponse.json(aiActionProposal({
      id: String(params.id), status: 'applied',
      executed_at: now.toISOString(),
      undo_deadline: new Date(now.getTime() + 60 * 60_000).toISOString(),
      undo_status: 'available', approved_by: 'mock-user', acting_user_id: 'mock-user',
    }));
  }),
  http.post(`${B}/ai/actions/proposals/:id/edit`, async ({ params, request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as { changes?: unknown[]; after?: unknown };
    return HttpResponse.json(aiActionProposal({
      id: String(params.id),
      ...(b.changes ? { changes: b.changes } : {}),
      ...(b.after !== undefined ? { after: b.after } : {}),
    }));
  }),
  http.post(`${B}/ai/actions/proposals/:id/reject`, async ({ params }) => {
    const denied = guard();
    if (denied) return denied;
    return HttpResponse.json(aiActionProposal({ id: String(params.id), status: 'rejected' }));
  }),
  http.post(`${B}/ai/actions/proposals/:id/undo`, async ({ params, request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as { idempotency_key?: string };
    if (!b.idempotency_key) return problem(422, 'validation_failed', 'Validation failed');
    return HttpResponse.json(aiActionProposal({
      id: String(params.id), status: 'undone', undo_status: 'undone',
      executed_at: new Date().toISOString(),
    }));
  }),
  http.get(`${B}/ai/actions/log`, () => {
    const denied = guard();
    if (denied) return denied;
    return HttpResponse.json({
      items: [{
        id: '00000000-0000-4000-8000-0000000000c1',
        proposal_id: '00000000-0000-4000-8000-0000000000a1',
        created_at: new Date().toISOString(), executed_at: new Date().toISOString(),
        acting_user_id: 'mock-user', approved_by: 'mock-user', mode: 'confirm',
        capability: 'ticket.classify',
        project_id: '00000000-0000-4000-8000-0000000000b1',
        title: 'Classify ticket category',
        changes: [{ field: 'category', label: 'Category', before: 'general', after: 'rf' }],
        status: 'applied', undo_status: 'available', error: null,
      }],
    });
  }),
  http.get(`${B}/ai/actions/settings`, () => {
    const denied = guard();
    if (denied) return denied;
    return HttpResponse.json({ settings: aiActionsSettings(), version: 1, can_edit: true });
  }),
  http.put(`${B}/ai/actions/settings`, async ({ request }) => {
    const denied = guard();
    if (denied) return denied;
    const b = (await request.json()) as Record<string, unknown>;
    const settings = { ...b };
    delete settings.reason;
    return HttpResponse.json({ settings: aiActionsSettings(settings), version: 2, can_edit: true });
  }),
];
