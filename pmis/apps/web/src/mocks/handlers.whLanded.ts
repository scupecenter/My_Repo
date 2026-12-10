// MSW handlers for the warehouse landed cost routes (contract 0.15.3580): the setting, the cost view of a shipment, the cost lines, the recompute, the manual line override, the stock valuation and the finance view. Synthetic data only; in memory, reset with the module.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { WhLandedState, WhLandedView, WhCostItem, WhValuation, WhLandedFinance } from '@/api/whLanded';
import { viewer } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
const admin = () => viewer()?.key === 'pm';
const tag = (v: number) => ({ headers: { ETag: `"${v}"` } });
const reasonBad = (r: unknown) => (String(r ?? '').trim().length < 3 ? problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] }) : null);

let state: WhLandedState = { enabled: false, post_valuation: false, method: 'value', kinds: ['freight', 'customs', 'insurance'], currency: 'USD', updated_at: null, updated_by: null, version: 1, can_edit: true };
const costs = new Map<string, WhCostItem[]>();
const overrides = new Map<string, number | null>();
export const resetMockWhLanded = () => {
  state = { enabled: false, post_valuation: false, method: 'value', kinds: ['freight', 'customs', 'insurance'], currency: 'USD', updated_at: null, updated_by: null, version: 1, can_edit: true };
  costs.clear(); overrides.clear();
};
const view = (id: string): WhLandedView => {
  const items = costs.get(id) ?? [];
  return {
    enabled: state.enabled, method: state.method, currency: state.currency, kinds: state.kinds, shipment_id: id,
    total_costs: items.reduce((a, c) => a + c.amount, 0),
    costs: items.map((c, i) => ({ ...c, id: `${id}-c${i + 1}` })),
    lines: [...overrides.entries()].map(([lineId, v]) => ({ line_id: lineId, landed_override: v })),
    invoice_candidates: [],
  };
};

export const whLandedHandlers = [
  http.get(`${B}/warehouse/inbound/landed-cost-settings`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ ...state, can_edit: admin() }, tag(state.version));
  }),
  http.put(`${B}/warehouse/inbound/landed-cost-settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (Number(h.replace(/"/g, '')) !== state.version) return problem(412, 'precondition_failed', 'The setting changed; reload and retry');
    const b = (await request.json()) as Partial<WhLandedState> & { reason?: string };
    if (b.method != null && !['value', 'qty', 'weight'].includes(String(b.method))) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/method', code: 'not_in_list' }] });
    const e = reasonBad(b.reason); if (e) return e;
    state = { ...state, enabled: b.enabled ?? state.enabled, post_valuation: b.post_valuation ?? state.post_valuation, method: b.method ?? state.method, kinds: b.kinds ?? state.kinds, currency: b.currency ?? state.currency, version: state.version + 1, updated_at: new Date().toISOString(), can_edit: true };
    return HttpResponse.json(state, tag(state.version));
  }),
  http.get(`${B}/warehouse/inbound/shipments/:id/landed-cost`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(view(String(params.id)));
  }),
  http.put(`${B}/warehouse/inbound/shipments/:id/costs`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    if (!state.enabled) return problem(422, 'disabled', 'The landed cost switch is off');
    const b = (await request.json()) as { items?: WhCostItem[]; reason?: string };
    const e = reasonBad(b.reason); if (e) return e;
    costs.set(String(params.id), b.items ?? []);
    return HttpResponse.json(view(String(params.id)));
  }),
  http.post(`${B}/warehouse/inbound/shipments/:id/costs/recompute`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    if (!state.enabled) return problem(422, 'disabled', 'The landed cost switch is off');
    const e = reasonBad(((await request.json()) as { reason?: string }).reason); if (e) return e;
    return HttpResponse.json(view(String(params.id)));
  }),
  http.put(`${B}/warehouse/inbound/lines/:id/landed-override`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    if (!state.enabled) return problem(422, 'disabled', 'The landed cost switch is off');
    const b = (await request.json()) as { landed_unit_cost?: number | null; reason?: string };
    const e = reasonBad(b.reason); if (e) return e;
    overrides.set(String(params.id), b.landed_unit_cost ?? null);
    return HttpResponse.json({ line_id: String(params.id), landed_override: b.landed_unit_cost ?? null });
  }),
  http.get(`${B}/warehouse/inbound/stock-valuation`, () => {
    const g = guard(); if (g) return g;
    const v: WhValuation = { enabled: state.enabled, post_valuation: state.post_valuation, currency: state.currency, total_value: 0, items: [] };
    return HttpResponse.json(v);
  }),
  http.get(`${B}/warehouse/inbound/landed-finance`, ({ request }) => {
    const g = guard(); if (g) return g;
    const order = new URL(request.url).searchParams.get('order_id');
    const f: WhLandedFinance = { enabled: state.enabled, currency: state.currency, ...(order ? { order_id: order, boq: [], costs_by_kind: [], costs_total: 0, costs_linked_to_invoice: 0, costs_not_linked: 0, invoices: [] } : { orders: [] }) };
    return HttpResponse.json(f);
  }),
];
