// MSW handlers for contract 0.15.0: /fleet/availability, the readiness of a Procurement assignment, and the booking extension / advance top-up (each answers a draft child record).
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { db, save } from './db';
import { guard, problem } from './handlers';
import { toRecord } from './handlers.registers';
import { recId, type MockRecord } from './registersData';

const B = API_BASE;
const VEHICLES = [
  { vehicle_id: 'veh-1', plate_no: 'TRP-1001', vehicle_type: 'Pickup', model: 'Hilux', home_region: 'Tripoli', driver_name: 'Demo Driver' },
  { vehicle_id: 'veh-2', plate_no: 'BNG-2002', vehicle_type: 'Van', model: 'Hiace', home_region: 'Benghazi', driver_name: null },
  { vehicle_id: 'veh-3', plate_no: 'TRP-3003', vehicle_type: 'Van', model: 'Hiace', home_region: 'Tripoli', driver_name: 'Demo Driver' },
];
const invalid = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid' }] });
const find = (key: string, id: unknown) => db().reg.records.find((x) => x.id === id && x.register_key === key);

/** A new draft version-1 record that continues `r` (the child booking / the top-up advance). */
function child(r: MockRecord, data: Record<string, unknown>): MockRecord {
  const id = recId(++db().reg.seq), now = new Date().toISOString();
  const c: MockRecord = { ...r, id, entity_id: id, version_no: 1, state: 'entry', current_level: 1, data: { ...r.data, ...data }, version: 1, return_count: 0, last_return_note: null, created_at: now, updated_at: now, steps: [] };
  db().reg.records.unshift(c);
  save();
  return c;
}

export const fleetHandlers = [
  http.get(`${B}/fleet/availability`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams, from = u.get('from'), to = u.get('to');
    if (!from || !to || from > to) return invalid(!from ? '/from' : '/to');
    const region = u.get('home_region'), type = u.get('vehicle_type');
    return HttpResponse.json({ items: VEHICLES.filter((v) => (!region || v.home_region === region) && (!type || v.vehicle_type === type)) });
  }),
  http.get(`${B}/registers/procurement/records/:id/readiness`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = find('procurement', params.id);
    return r ? HttpResponse.json({ readiness: r.data.vehicle_required ? 'awaiting_vehicle' : 'ready_to_mobilize', ready_date: null, approved: r.state === 'approved' }) : problem(404, 'not_found', 'Record not found');
  }),
  http.post(`${B}/registers/car_dispatcher/records/:id/extend`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const r = find('car_dispatcher', params.id);
    if (!r) return problem(404, 'not_found', 'Record not found');
    const to = ((await request.json()) as { to_date?: string }).to_date;
    if (!to || to <= String(r.data.to_date ?? '')) return invalid('/to_date');
    if (r.state !== 'approved') return problem(409, 'invalid_transition', 'Only a reserved booking can be extended');
    const c = child(r, { from_date: r.data.to_date, to_date: to, parent_booking_id: r.entity_id });
    return HttpResponse.json(toRecord(c), { status: 201, headers: { ETag: '"1"' } });
  }),
  http.post(`${B}/registers/financial_advances/records/:id/top-up`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const r = find('financial_advances', params.id);
    if (!r) return problem(404, 'not_found', 'Record not found');
    const b = (await request.json()) as { requested_amount?: number; period_to?: string };
    if (b.requested_amount !== undefined && !(b.requested_amount > 0)) return invalid('/requested_amount');
    if (r.state !== 'approved') return problem(409, 'invalid_transition', 'Only an approved advance can be topped up');
    const c = child(r, { ...(b.requested_amount ? { requested_amount: b.requested_amount } : {}), ...(b.period_to ? { period_to: b.period_to } : {}) });
    return HttpResponse.json(toRecord(c), { status: 201, headers: { ETag: '"1"' } });
  }),
  http.get(`${B}/fleet/pmo-report`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ owner: 'PMO', dispatcher_role: 'FLEET_DISPATCHER', from: '2026-12-01', to: '2026-12-31', vehicles: VEHICLES.length, booked_vehicle_days: 0, utilisation_percent: 0, by_project: [], overdue_returns: [] });
  }),
  http.get(`${B}/field-trips/assignment-hub`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ hub: 'assignment_hub', owner: 'PMO', screen: '/assignment-hub', dashboard_display_only: true,
      counters: { requested: 0, drafting: 0, ready: 0, issued: 0, uploaded: 0, closed: 0, open: 0, overdue: 0, escalated: 0, closed_today: 0 },
      items: [], relations: { car_hub: { screen: '/registers/car_dispatcher', available_vehicles: 0, reserved_vehicles: 0, vehicles: 0, utilisation_percent: 0 },
        financial_hub: { screen: '/finance-hub', expenses: { count: 0, total: 0 } },
        dashboard: { screen: '/pmo', display_only: true, cards_open_hub: '/assignment-hub' },
        reports: { fleet_pmo_report: '/fleet/pmo-report' } } });
  }),
  http.get(`${B}/field-trips/assignment/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ record_id: params.id, entity_id: params.id, state: 'requested', executor_user_id: null, executor_position: null, draft_text: null, issued_by_user_id: null, issued_at: null, uploaded_at: null, closed_by_user_id: null, closed_at: null, pmo_request_id: null, project_id: null, unified_request: null, settings: { enabled: true, link_unified_request: true, executor_position_codes: ['PMO_COORDINATOR', 'PMO_ANALYST', 'PROJ_SUPPORT'], issuer_position_codes: ['PMO_MANAGER'], require_uploaded_copy: true, print_only_letter: true }, eligible_executors: [] });
  }),
  http.post(`${B}/field-trips/assignment/link/:requestId`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ linked: true, available: true, created: false, request_id: params.requestId, record_id: params.requestId, entity_id: params.requestId, project_id: null, request_state: 'in_preparation', assignment_state: 'requested' });
  }),
  http.post(`${B}/field-trips/assignment/:id/choose-executor`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { executor_user_id: string; position_code: string };
    return HttpResponse.json({ record_id: params.id, entity_id: params.id, state: 'drafting', executor_user_id: b.executor_user_id, executor_position: b.position_code, draft_text: null, issued_by_user_id: null, issued_at: null, uploaded_at: null, closed_by_user_id: null, closed_at: null, settings: { enabled: true, executor_position_codes: ['PMO_COORDINATOR'], issuer_position_codes: ['PMO_MANAGER'], require_uploaded_copy: true, print_only_letter: true }, eligible_executors: [] });
  }),
  http.post(`${B}/field-trips/assignment/:id/draft`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { draft_text: string };
    return HttpResponse.json({ record_id: params.id, entity_id: params.id, state: 'ready', executor_user_id: null, executor_position: null, draft_text: b.draft_text, issued_by_user_id: null, issued_at: null, uploaded_at: null, closed_by_user_id: null, closed_at: null, settings: { enabled: true, executor_position_codes: ['PMO_COORDINATOR'], issuer_position_codes: ['PMO_MANAGER'], require_uploaded_copy: true, print_only_letter: true }, eligible_executors: [] });
  }),
  http.post(`${B}/field-trips/assignment/:id/issue`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ record_id: params.id, entity_id: params.id, state: 'issued', executor_user_id: null, executor_position: null, draft_text: null, issued_by_user_id: null, issued_at: new Date().toISOString(), uploaded_at: null, closed_by_user_id: null, closed_at: null, settings: { enabled: true, executor_position_codes: ['PMO_COORDINATOR'], issuer_position_codes: ['PMO_MANAGER'], require_uploaded_copy: true, print_only_letter: true }, eligible_executors: [] });
  }),
  http.post(`${B}/field-trips/assignment/:id/close`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ record_id: params.id, entity_id: params.id, state: 'closed', executor_user_id: null, executor_position: null, draft_text: null, issued_by_user_id: null, issued_at: null, uploaded_at: null, closed_by_user_id: null, closed_at: new Date().toISOString(), settings: { enabled: true, executor_position_codes: ['PMO_COORDINATOR'], issuer_position_codes: ['PMO_MANAGER'], require_uploaded_copy: true, print_only_letter: true }, eligible_executors: [] });
  }),
];
