// MSW handlers for /warehouse/* and /as-built/items, following contracts/openapi.yaml 0.4.8. Writes need the System Admin account (the mock `pm`).
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { db, viewer } from './db';
import { guard, page, problem } from './handlers';
import { whLotsEnabled } from './handlers.settings';
import { uid } from './ids';
import { SITE_COUNT, siteIndex, siteMeta } from './sites';
import { dispatchOf } from './warehouseData';

const B = API_BASE;
const W = () => db().wh;
const tag = (v: number) => ({ headers: { ETag: `"${v}"` } });
const SEQ_EDITS = new Map<string, Record<string, unknown>>();
type MockStore = { id: string; code: string; name_en: string; name_ar: string | null; region_id: number; is_active: boolean; version: number };
const STORES = new Map<string, MockStore>();
function saveStore(id: string | null, b: Record<string, unknown>) {
  const g = guard(); if (g) return g;
  if (!admin()) return problem(403, 'forbidden', 'Not allowed');
  if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
  const code = String(b.code ?? '').toUpperCase();
  if ([...STORES.values()].some((s) => s.code === code && s.id !== id)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/code', code: 'duplicate' }] });
  const cur = id ? STORES.get(id) : undefined;
  if (id && !cur) return problem(404, 'not_found', 'Unknown store');
  const row: MockStore = { id: cur?.id ?? crypto.randomUUID(), code, name_en: String(b.name_en), name_ar: (b.name_ar as string | null) ?? null, region_id: Number(b.region_id), is_active: typeof b.is_active === 'boolean' ? b.is_active : cur?.is_active ?? true, version: (cur?.version ?? 0) + 1 };
  STORES.set(row.id, row);
  return HttpResponse.json(row, { status: id ? 200 : 201 });
}
const LIMITS = new Map<string, { level: number; qty: number | null; max?: number | null; n: number }>();
const ITEM_SUP = new Map<string, Map<string, boolean>>();
// 0.15.851 (N-101): the gate log and the demand of the plan (in memory, reset with the module).
const GATE_LOG: { id: string; movement_id: string; direction: 'in' | 'out'; site_id: string; region_id: number; vehicle: string | null; driver: string | null; note: string | null; passed_at: string; record_type: string; doc_no: string | null; site_code: string | null }[] = [];
const RMA_SUPPLIERS = [{ id: '00000000-0000-4000-8000-0000000000a1', name: 'Acme Telecom Supply' }, { id: '00000000-0000-4000-8000-0000000000a2', name: 'Delta Cables' }];
const RMAS: { id: string; rma_no: string; item_id: string; item_code: string; item_name: string; qty: number; supplier: string; supplier_party_id: string | null; status: string; reason: string; movement_id: string | null; sent_on: string; resolved_on: null; resolution_note: null; version: number; created_at: string }[] = [];
/** 1497: the valuation setting of the mock (off by default). */
const VAL = { enabled: false, v: 1 };
const PAC = { src: 'as_built' as 'as_built' | 'net', n: 0 };
const VENDORS = new Map<number, { v: string | null; n: number }>();
const admin = () => viewer()?.key === 'pm';
const has = (q: string, ...s: (string | null | undefined)[]) => !q || s.join(' ').toLowerCase().includes(q.toLowerCase());
const stale = (req: Request, v: number) => {
  const h = req.headers.get('If-Match');
  if (!h) return problem(428, 'precondition_required', 'If-Match is required');
  return Number(h.replace(/"/g, '')) === v ? null : problem(412, 'precondition_failed', 'The item changed; reload and retry');
};
type Body = Record<string, unknown> & { reason?: string };
const bad = (b: Body) => String(b.reason ?? '').trim().length < 3 ? problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] }) : null;

/** P6: the extra columns of the item master (mock of field_definitions of the warehouse item). */
type MockCol = { code: string; label_en: string; label_ar: string | null; data_type: string; required: boolean; section: string | null; sort_order: number; in_templates: boolean; in_exports: boolean; in_list_filters: boolean; is_active: boolean; version: number; has_values: boolean };
const itemCols: MockCol[] = [];

/** 0565: the entity locks of the Warehouse and the Daily Plan (in memory, reset with the module). */
const ENT_LOCKS: { id: string; kind: string; target_id: string; reason: string; locked_at: string; locked_by: string | null; label: string | null }[] = [];
const ENT_COLS: { id: string; kind: string; field: string; reason: string; locked_at: string; locked_by: string | null }[] = [];

/** The lots of the first stock item, oldest expiry first (a lot without a date last). */
const mockLots = () => {
  const s = W().stock[0];
  if (!s) return [];
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const row = (lot_no: string, expiry_date: string | null, on_hand: number, reserved: number) => ({ item_id: s.item_id, item_code: s.item_code, item_name: s.item_name, uom: s.uom ?? null, lot_no, expiry_date, on_hand, reserved, available: on_hand - reserved });
  return [row('L-OLD', day(12), 10, 0), row('L-NEW', day(200), 40, 5), row('L-NODATE', null, 3, 0)];
};

export const warehouseHandlers = [
  http.get(`${B}/entity-locks`, ({ request }) => {
    const g = guard(); if (g) return g;
    const kind = new URL(request.url).searchParams.get('kind');
    return HttpResponse.json({ records: ENT_LOCKS.filter((l) => !kind || l.kind === kind), columns: ENT_COLS.filter((c) => !kind || c.kind === kind) });
  }),
  http.post(`${B}/entity-locks/columns/:kind/:field`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as Body; const e = bad(b); if (e) return e;
    if (ENT_COLS.some((c) => c.kind === params.kind && c.field === params.field)) return problem(409, 'invalid_transition', 'This column is already locked.');
    ENT_COLS.push({ id: crypto.randomUUID(), kind: String(params.kind), field: String(params.field), reason: String(b.reason), locked_at: new Date().toISOString(), locked_by: null });
    return HttpResponse.json({ kind: params.kind, field: params.field, locked: true });
  }),
  http.delete(`${B}/entity-locks/columns/:kind/:field`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as Body; const e = bad(b); if (e) return e;
    const i = ENT_COLS.findIndex((c) => c.kind === params.kind && c.field === params.field);
    if (i < 0) return problem(409, 'invalid_transition', 'This column is not locked.');
    ENT_COLS.splice(i, 1);
    return HttpResponse.json({ kind: params.kind, field: params.field, locked: false });
  }),
  http.post(`${B}/entity-locks/:kind/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as Body; const e = bad(b); if (e) return e;
    if (ENT_LOCKS.some((l) => l.kind === params.kind && l.target_id === params.id)) return problem(409, 'invalid_transition', 'This record is already locked.');
    ENT_LOCKS.push({ id: crypto.randomUUID(), kind: String(params.kind), target_id: String(params.id), reason: String(b.reason), locked_at: new Date().toISOString(), locked_by: null, label: null });
    return HttpResponse.json({ kind: params.kind, id: params.id, locked: true });
  }),
  http.delete(`${B}/entity-locks/:kind/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as Body; const e = bad(b); if (e) return e;
    const i = ENT_LOCKS.findIndex((l) => l.kind === params.kind && l.target_id === params.id);
    if (i < 0) return problem(409, 'invalid_transition', 'This record is not locked.');
    ENT_LOCKS.splice(i, 1);
    return HttpResponse.json({ kind: params.kind, id: params.id, locked: false });
  }),
  http.get(`${B}/warehouse/item-columns`, ({ request }) => {
    const g = guard(); if (g) return g;
    const all = new URL(request.url).searchParams.get('include_inactive') === 'true';
    if (all && !admin()) return problem(403, 'forbidden', 'Not allowed');
    return HttpResponse.json({ items: itemCols.filter((c) => all || c.is_active).sort((a, b) => a.sort_order - b.sort_order) });
  }),
  http.post(`${B}/warehouse/item-columns`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as Body & { code: string; label_en: string; data_type: string };
    const e = bad(b); if (e) return e;
    if (itemCols.some((c) => c.code === b.code)) return problem(409, 'duplicate', 'A column with this code exists already.');
    const { reason: _r, ...rest } = b; void _r;
    const row = { label_ar: null, required: false, section: null, in_templates: true, in_exports: true, in_list_filters: false, is_active: true, ...rest, sort_order: Math.max(0, ...itemCols.map((c) => c.sort_order)) + 10, version: 1, has_values: false } as MockCol;
    itemCols.push(row);
    return HttpResponse.json(row, { status: 201, ...tag(1) });
  }),
  http.patch(`${B}/warehouse/item-columns/:code`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const c = itemCols.find((x) => x.code === params.code);
    if (!c) return problem(404, 'not_found', 'No column has this code.');
    const s = stale(request, c.version); if (s) return s;
    const b = (await request.json()) as Body;
    const e = bad(b); if (e) return e;
    const { reason: _r, ...rest } = b; void _r;
    Object.assign(c, rest, { version: c.version + 1 });
    return HttpResponse.json(c, tag(c.version));
  }),
  http.get(`${B}/warehouse/items`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams, q = u.get('q') ?? '', cat = u.get('category');
    return page(W().items.filter((x) => (u.get('include_inactive') === 'true' || x.is_active) && (!cat || x.category === cat) && has(q, x.code, x.name_en, x.name_ar)).map((x) => ({ ...x, deletable: !W().inUse.includes(x.code) && !W().stock.some((s) => s.item_code === x.code) && !x.as_built_item_code })));
  }),
  http.post(`${B}/warehouse/items`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as Body & { code: string };
    const e = bad(b); if (e) return e;
    if (W().items.some((x) => x.code === b.code)) return problem(409, 'duplicate', 'Item code already exists');
    const row = { is_active: true, serial_tracked: false, as_built_item_code: null, ...b, id: uid(`wh-${b.code}`), version: 1 } as never as (typeof W extends () => infer R ? R : never)['items'][number];
    delete (row as Body).reason;
    W().items.push(row);
    return HttpResponse.json(row, { status: 201, ...tag(1) });
  }),
  // 0567: the audit trail of one item (mock: one earlier edit of the name)
  http.get(`${B}/warehouse/items/:id/history`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const it = W().items.find((x) => x.id === params.id);
    if (!it) return problem(404, 'not_found', 'Item not found');
    return HttpResponse.json([{ id: `h-${it.id}`, at: '2026-11-01T08:00:00Z', action: 'warehouse_item_save', actor: { display_name: 'Mock admin' }, reason: 'Earlier edit', changes: [{ field: 'name_en', from: `${it.name_en ?? ''} (old)`, to: it.name_en ?? '' }] }]);
  }),
  http.patch(`${B}/warehouse/items/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const it = W().items.find((x) => x.id === params.id);
    if (!it) return problem(404, 'not_found', 'Item not found');
    const s = stale(request, it.version); if (s) return s;
    const b = (await request.json()) as Body;
    const e = bad(b); if (e) return e;
    // Unit and serial tracking of an item with movements are fixed; an item with a pending movement cannot be deactivated.
    const used = W().inUse.includes(it.code);
    if (used && (('uom' in b && b.uom !== it.uom) || ('serial_tracked' in b && b.serial_tracked !== it.serial_tracked))) return problem(422, 'item_in_use', 'Item is in use');
    if (used && b.is_active === false) return problem(422, 'item_in_use', 'Item has a pending movement');
    const { reason: _r, custom, ...rest } = b; void _r;
    Object.assign(it, rest, { version: it.version + 1 });
    if (custom && typeof custom === 'object') {
      const cur = ((it as { custom?: Record<string, unknown> }).custom ??= {});
      Object.entries(custom as Record<string, unknown>).forEach(([k, v]) => { if (v === null) delete cur[k]; else cur[k] = v; });
    }
    return HttpResponse.json(it, tag(it.version));
  }),
  http.delete(`${B}/warehouse/items/:id`, ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const it = W().items.find((x) => x.id === params.id);
    if (!it) return problem(404, 'not_found', 'Item not found');
    const s = stale(request, it.version); if (s) return s;
    if ((new URL(request.url).searchParams.get('reason') ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Reason is required');
    // 0565: hide, never delete (is_active false, the version moves)
    if (ENT_LOCKS.some((l) => l.kind === 'wh_item' && l.target_id === it.id)) return problem(403, 'register_locked', 'This record is locked');
    it.is_active = false; it.version += 1;
    return HttpResponse.json({ id: it.id, deleted: true, hidden: true });
  }),
  // 1497: the valuation switch (off by default), the serial lookup and a receipt with unit costs.
  http.get(`${B}/warehouse/valuation`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ enabled: VAL.enabled, updated_at: null, updated_by: null, version: VAL.v, can_edit: admin() }, tag(VAL.v));
  }),
  http.put(`${B}/warehouse/valuation`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'action_forbidden', 'Only a System Admin changes the warehouse valuation.');
    const b = (await request.json()) as Body & { enabled?: boolean };
    const e = bad(b); if (e) return e;
    const st = stale(request, VAL.v); if (st) return st;
    if (typeof b.enabled !== 'boolean') return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/enabled', code: 'required' }] });
    VAL.enabled = b.enabled; VAL.v += 1;
    return HttpResponse.json({ enabled: VAL.enabled, updated_at: null, updated_by: null, version: VAL.v, can_edit: true }, tag(VAL.v));
  }),
  http.get(`${B}/warehouse/serials/:serial`, ({ params }) => {
    const g = guard(); if (g) return g;
    const sn = String(params.serial);
    if (sn.toUpperCase() !== 'SN-DEMO-1') return problem(404, 'not_found', 'No such serial number, or it is not visible to you.');
    return HttpResponse.json({ serial_no: 'SN-DEMO-1', state: 'issued', status: 'Dispatched', item: { id: W().stock[0]?.item_id ?? uid('item'), code: W().stock[0]?.item_code ?? 'ANT-900', name: W().stock[0]?.item_name ?? 'Item' }, site_code: siteMeta(1).code ?? null, pl_invoice_no: null, dn_no: 'DN-1', rn_no: null, return_condition: null, dispatch_date: null,
      history: [{ movement_id: uid('mv-a'), record_type: 'pl', kind: 'receipt', status: 'posted', doc_no: 'PL-1', site_code: null, condition: null, at: '2026-11-01T08:00:00Z' }, { movement_id: uid('mv-b'), record_type: 'te_dn', kind: 'issue', status: 'posted', doc_no: 'DN-1', site_code: null, condition: null, at: '2026-11-05T08:00:00Z' }],
      equipment: { record_id: uid('te-1'), equipment_no: 'TE-0001', site_id: null, site_code: null, next_due_date: '2027-01-15', custodian: { id: uid('user-pm'), display_name: 'Demo User 01', employee_id: null } } });
  }),
  http.post(`${B}/warehouse/movements`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { record_type?: string; doc_no?: string; store_id?: string; lines?: { item_id: string; qty: number; unit_cost?: number | null; serials?: string[] }[] };
    if (!['pl', 'open'].includes(b.record_type ?? '')) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/record_type', code: 'not_in_list' }] });
    const lines = b.lines ?? [];
    if (b.store_id && !STORES.get(b.store_id)?.is_active) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/store_id', code: 'unknown_store' }] });
    if (!lines.length) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/lines', code: 'required' }] });
    for (const [i, l] of lines.entries()) {
      if (l.unit_cost !== undefined && l.unit_cost !== null && !VAL.enabled) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/lines/${i}/unit_cost`, code: 'valuation_off' }] });
      if (l.unit_cost !== undefined && l.unit_cost !== null && l.unit_cost < 0) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/lines/${i}/unit_cost`, code: 'out_of_range' }] });
    }
    const n = W().movements.length + 1;
    const mvt = { store_id: b.store_id ?? null, store_code: b.store_id ? (STORES.get(b.store_id)?.code ?? null) : null, id: uid(`wh-rc-${n}`), doc_no: b.doc_no ?? `${(b.record_type ?? 'pl').toUpperCase()}-WH-2026-${String(n).padStart(4, '0')}`, record_type: b.record_type, kind: 'receipt', status: 'pending', site_id: null, site_code: null, register_record_id: uid(`wh-rc-rec-${n}`), reserved: false, version: 1,
      lines: lines.map((l) => ({ item_id: l.item_id, item_code: W().stock.find((x) => x.item_id === l.item_id)?.item_code ?? '', qty: l.qty, unit_cost: l.unit_cost ?? null })), created_by: { id: uid('user-pm'), display_name: 'Demo User 01' }, created_at: new Date().toISOString(), posted_at: null,
    } as never as (typeof W extends () => infer R ? R : never)['movements'][number];
    W().movements.push(mvt);
    return HttpResponse.json(mvt, { status: 201, ...tag(1) });
  }),
  // 1497: the valuation switch (off by default), the serial lookup and a receipt with unit costs.
  http.get(`${B}/warehouse/valuation`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ enabled: VAL.enabled, updated_at: null, updated_by: null, version: VAL.v, can_edit: admin() }, tag(VAL.v));
  }),
  http.put(`${B}/warehouse/valuation`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'action_forbidden', 'Only a System Admin changes the warehouse valuation.');
    const b = (await request.json()) as Body & { enabled?: boolean };
    const e = bad(b); if (e) return e;
    const st = stale(request, VAL.v); if (st) return st;
    if (typeof b.enabled !== 'boolean') return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/enabled', code: 'required' }] });
    VAL.enabled = b.enabled; VAL.v += 1;
    return HttpResponse.json({ enabled: VAL.enabled, updated_at: null, updated_by: null, version: VAL.v, can_edit: true }, tag(VAL.v));
  }),
  http.get(`${B}/warehouse/serials/:serial`, ({ params }) => {
    const g = guard(); if (g) return g;
    const sn = String(params.serial);
    if (sn.toUpperCase() !== 'SN-DEMO-1') return problem(404, 'not_found', 'No such serial number, or it is not visible to you.');
    return HttpResponse.json({ serial_no: 'SN-DEMO-1', state: 'issued', status: 'Dispatched', item: { id: W().stock[0]?.item_id ?? uid('item'), code: W().stock[0]?.item_code ?? 'ANT-900', name: W().stock[0]?.item_name ?? 'Item' }, site_code: siteMeta(1).code ?? null, pl_invoice_no: null, dn_no: 'DN-1', rn_no: null, return_condition: null, dispatch_date: null,
      history: [{ movement_id: uid('mv-a'), record_type: 'pl', kind: 'receipt', status: 'posted', doc_no: 'PL-1', site_code: null, condition: null, at: '2026-11-01T08:00:00Z' }, { movement_id: uid('mv-b'), record_type: 'te_dn', kind: 'issue', status: 'posted', doc_no: 'DN-1', site_code: null, condition: null, at: '2026-11-05T08:00:00Z' }],
      equipment: { record_id: uid('te-1'), equipment_no: 'TE-0001', site_id: null, site_code: null, next_due_date: '2027-01-15', custodian: { id: uid('user-pm'), display_name: 'Demo User 01', employee_id: null } } });
  }),
  http.post(`${B}/warehouse/movements`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { record_type?: string; doc_no?: string; store_id?: string; procurement_order_id?: string; lines?: { item_id: string; qty: number; unit_cost?: number | null; serials?: string[] }[] };
    if (!['pl', 'open'].includes(b.record_type ?? '')) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/record_type', code: 'not_in_list' }] });
    const lines = b.lines ?? [];
    if (b.store_id && !STORES.get(b.store_id)?.is_active) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/store_id', code: 'unknown_store' }] });
    if (!lines.length) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/lines', code: 'required' }] });
    for (const [i, l] of lines.entries()) {
      if (l.unit_cost !== undefined && l.unit_cost !== null && !VAL.enabled) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/lines/${i}/unit_cost`, code: 'valuation_off' }] });
      if (l.unit_cost !== undefined && l.unit_cost !== null && l.unit_cost < 0) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/lines/${i}/unit_cost`, code: 'out_of_range' }] });
    }
    const n = W().movements.length + 1;
    const mvt = { store_id: b.store_id ?? null, store_code: b.store_id ? (STORES.get(b.store_id)?.code ?? null) : null, id: uid(`wh-rc-${n}`), doc_no: b.doc_no ?? `${(b.record_type ?? 'pl').toUpperCase()}-WH-2026-${String(n).padStart(4, '0')}`, record_type: b.record_type, kind: 'receipt', status: 'pending', site_id: null, site_code: null, register_record_id: uid(`wh-rc-rec-${n}`), reserved: false, version: 1,
      procurement_order_id: b.procurement_order_id ?? null,
      lines: lines.map((l) => ({ item_id: l.item_id, item_code: W().stock.find((x) => x.item_id === l.item_id)?.item_code ?? '', qty: l.qty, unit_cost: l.unit_cost ?? null })), created_by: { id: uid('user-pm'), display_name: 'Demo User 01' }, created_at: new Date().toISOString(), posted_at: null,
    } as never as (typeof W extends () => infer R ? R : never)['movements'][number];
    W().movements.push(mvt);
    return HttpResponse.json(mvt, { status: 201, ...tag(1) });
  }),
  http.get(`${B}/warehouse/stock`, ({ request }) => {
    const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams.get('q') ?? '';
    return page(W().stock.filter((s) => has(q, s.item_code, s.item_name)));
  }),
  // Contract 0.15.1510: the stock per lot (oldest expiry first) and the first-expiry-first suggestion. Nothing is listed while the option is off.
  // Contract 0.15.3822: the stock per lot (oldest expiry first) and the first-expiry-first suggestion. Nothing is listed while the option is off.
  http.get(`${B}/warehouse/stock/lots`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ enabled: whLotsEnabled(), items: whLotsEnabled() ? mockLots() : [] });
  }),
  http.get(`${B}/warehouse/lots/suggest`, ({ request }) => {
    const g = guard(); if (g) return g;
    const qty = Number(new URL(request.url).searchParams.get('qty'));
    if (!whLotsEnabled()) return HttpResponse.json({ enabled: false, allocations: [], short: qty });
    let left = qty; const allocations: { lot_no: string; expiry_date: string | null; qty: number }[] = [];
    for (const l of mockLots()) { if (left <= 0) break; const take = Math.min(left, l.available); if (take > 0) { allocations.push({ lot_no: l.lot_no, expiry_date: l.expiry_date, qty: take }); left -= take; } }
    return HttpResponse.json({ enabled: true, allocations, short: left });
  }),
  // Contract 0.12.1 (P7): the TE dispatch (D6) and the owner data still missing (Q107).
  http.get(`${B}/warehouse/materials-flow`, () => HttpResponse.json({
    orders_included: true, installed_included: true, items: 2, flagged: 1, truncated: false,
    rows: [
      { item_id: 'i-1', item_code: 'CBL-01', name: 'Fiber cable 24F', name_ar: null, unit: 'm', boq: 1000, ordered: 1000, received: 1200, issued: 1100, returned: 50, installed: 900, on_hand_site: 1050, flags: ['received_over_boq', 'not_installed'] },
      { item_id: 'i-2', item_code: 'ODF-02', name: 'ODF 24 port', name_ar: null, unit: 'pc', boq: 10, ordered: 10, received: 10, issued: 8, returned: 0, installed: 8, on_hand_site: 8, flags: [] },
    ],
  })),
  http.get(`${B}/warehouse/dispatch-status`, ({ request }) => {
    const g = guard(); if (g) return g;
    const st = new URL(request.url).searchParams.get('need_status');
    // Q281 (0.13.1): a site whose overall status is Cancelled is left out of the list; its own page (below) still answers
    const rows = Array.from({ length: Math.min(SITE_COUNT, 12) }, (_, i) => i).filter((i) => siteMeta(i).status !== 'cancelled').map((i) => dispatchOf(i)).filter((d) => !st || d.need_status === st);
    return page(rows.map(({ lines: _l, ...d }) => { void _l; return d; }));
  }),
  http.get(`${B}/warehouse/dispatch-status/:siteId`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = siteIndex(String(params.siteId));
    if (i < 0 || i >= SITE_COUNT) return problem(404, 'not_found', 'The site does not exist or is not visible to you.');
    return HttpResponse.json(dispatchOf(i));
  }),
  http.get(`${B}/warehouse/config-gaps`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(W().gaps);
  }),
  // RG-ASB (migration 2912): where the CW PAC form takes its quantities.
  http.get(`${B}/warehouse/pac-settings`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ qty_source: PAC.src, version: PAC.n });
  }),
  http.put(`${B}/warehouse/pac-settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { qty_source?: string; reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    if (b.qty_source !== 'as_built' && b.qty_source !== 'net') return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/qty_source', code: 'invalid' }] });
    PAC.src = b.qty_source; PAC.n += 1;
    return HttpResponse.json({ qty_source: PAC.src, version: PAC.n });
  }),
  http.get(`${B}/warehouse/region-vendors`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: [1, 2, 3, 4, 5, 6, 7].map((r) => ({ region_id: r, region_name: `Region ${r}`, wl_vendor: VENDORS.get(r)?.v ?? null, version: VENDORS.get(r)?.n ?? 0 })) });
  }),
  http.put(`${B}/warehouse/region-vendors/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { wl_vendor?: string | null; reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    if (b.wl_vendor !== null && (typeof b.wl_vendor !== 'string' || !b.wl_vendor.trim())) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/wl_vendor', code: 'not_in_list' }] });
    const id = Number(params.id), cur = VENDORS.get(id);
    VENDORS.set(id, { v: (b.wl_vendor ?? null) as string | null, n: (cur?.n ?? 0) + 1 });
    const gaps = W().gaps.regions_without_wl_vendor.filter((r: number) => r !== id);
    W().gaps.regions_without_wl_vendor = b.wl_vendor ? gaps : [...gaps, id].sort();
    return HttpResponse.json({ region_id: id, wl_vendor: b.wl_vendor ?? null, version: (cur?.n ?? 0) + 1 });
  }),
  // Contract 0.15.1541: suppliers of an item.
  http.get(`${B}/warehouse/items/:id/suppliers`, ({ params }) => {
    const g = guard(); if (g) return g;
    const rows = [...(ITEM_SUP.get(String(params.id)) ?? new Map()).entries()].map(([pid, preferred]) => ({ supplier_party_id: pid, supplier: RMA_SUPPLIERS.find((x) => x.id === pid)?.name ?? pid, is_preferred: preferred, is_active: true }));
    return HttpResponse.json({ items: rows.sort((a, b) => Number(b.is_preferred) - Number(a.is_preferred)) });
  }),
  http.put(`${B}/warehouse/items/:id/suppliers/:pid`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { state?: string; reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    const id = String(params.id), pid = String(params.pid), m = ITEM_SUP.get(id) ?? new Map<string, boolean>();
    if (b.state === 'removed') m.delete(pid);
    else { if (b.state === 'preferred') for (const k of m.keys()) m.set(k, false); m.set(pid, b.state === 'preferred'); }
    ITEM_SUP.set(id, m);
    return HttpResponse.json({ item_id: id, supplier_party_id: pid, state: b.state });
  }),
  // Contract 0.15.1540: stores of a region.
  http.get(`${B}/warehouse/stores`, ({ request }) => {
    const g = guard(); if (g) return g;
    const all = new URL(request.url).searchParams.get('include_inactive') === 'true';
    return HttpResponse.json({ items: [...STORES.values()].filter((s) => all || s.is_active).sort((a, b) => (a.code < b.code ? -1 : 1)) });
  }),
  // Contract 0.15.1594: stock per item and store (receipts that name a store add to it).
  http.get(`${B}/warehouse/stock/stores`, ({ request }) => {
    const g = guard(); if (g) return g;
    const only = new URL(request.url).searchParams.get('store_id');
    const rows = new Map<string, { item_id: string; item_code: string; item_name: string; uom: string | null; store_id: string | null; store_code: string | null; on_hand: number; reserved: number; available: number }>();
    for (const m of W().movements as unknown as { kind?: string; store_id?: string | null; lines?: { item_id: string; item_code?: string; qty: number }[] }[]) {
      const sid = m.store_id ?? null;
      if (only && sid !== only) continue;
      for (const l of m.lines ?? []) {
        const k = `${l.item_id}|${sid ?? ''}`;
        const r = rows.get(k) ?? { item_id: l.item_id, item_code: l.item_code ?? '', item_name: '', uom: null, store_id: sid, store_code: sid ? (STORES.get(sid)?.code ?? null) : null, on_hand: 0, reserved: 0, available: 0 };
        r.reserved += m.kind === 'receipt' ? 0 : l.qty; r.available = r.on_hand - r.reserved;
        rows.set(k, r);
      }
    }
    return HttpResponse.json({ items: [...rows.values()] });
  }),
  // Contract 0.15.1595: pick list (read-only), lines that take stock out, bins are off in the mock.
  // Contract 0.15.1602: bin per store (the mock accepts it).
  http.put(`${B}/warehouse/store-bins/:item/:store`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { bin_location: string };
    return HttpResponse.json({ item_id: params.item, store_id: params.store, bin_location: b.bin_location || null, version: 1 });
  }),
  http.get(`${B}/warehouse/movements/:id/pick-list`, ({ params }) => {
    const g = guard(); if (g) return g;
    const m = (W().movements as unknown as { id: string; doc_no?: string | null; record_type?: string; kind: string; status: string; site_code?: string | null; store_id?: string | null; lines?: { item_id: string; item_code?: string; description?: string; uom?: string | null; qty: number }[] }[]).find((x) => x.id === params.id);
    if (!m) return HttpResponse.json({ type: 'about:blank', title: 'Not found', status: 404, code: 'not_found' }, { status: 404 });
    const lines = (m.lines ?? []).filter((l) => m.kind === 'issue' || l.qty < 0).map((l) => ({ item_id: l.item_id, item_code: l.item_code ?? '', description: l.description ?? '', uom: l.uom ?? null, qty: Math.abs(l.qty), bins: [] }));
    return HttpResponse.json({ movement_id: m.id, doc_no: m.doc_no ?? null, record_type: m.record_type ?? '', kind: m.kind, status: m.status, site_code: m.site_code ?? null, store_id: m.store_id ?? null, store_code: m.store_id ? (STORES.get(m.store_id)?.code ?? null) : null, bins_enabled: false, lines });
  }),
  http.post(`${B}/warehouse/stores`, async ({ request }) => saveStore(null, await request.json() as Record<string, unknown>)),
  http.put(`${B}/warehouse/stores/:id`, async ({ params, request }) => saveStore(String(params.id), await request.json() as Record<string, unknown>)),
  // Contract 0.15.1540: stores of a region.
  http.get(`${B}/warehouse/stores`, ({ request }) => {
    const g = guard(); if (g) return g;
    const all = new URL(request.url).searchParams.get('include_inactive') === 'true';
    return HttpResponse.json({ items: [...STORES.values()].filter((s) => all || s.is_active).sort((a, b) => (a.code < b.code ? -1 : 1)) });
  }),
  // Contract 0.15.1594: stock per item and store (receipts that name a store add to it).
  http.get(`${B}/warehouse/stock/stores`, ({ request }) => {
    const g = guard(); if (g) return g;
    const only = new URL(request.url).searchParams.get('store_id');
    const rows = new Map<string, { item_id: string; item_code: string; item_name: string; uom: string | null; store_id: string | null; store_code: string | null; on_hand: number; reserved: number; available: number }>();
    for (const m of W().movements as unknown as { kind?: string; store_id?: string | null; lines?: { item_id: string; item_code?: string; qty: number }[] }[]) {
      const sid = m.store_id ?? null;
      if (only && sid !== only) continue;
      for (const l of m.lines ?? []) {
        const k = `${l.item_id}|${sid ?? ''}`;
        const r = rows.get(k) ?? { item_id: l.item_id, item_code: l.item_code ?? '', item_name: '', uom: null, store_id: sid, store_code: sid ? (STORES.get(sid)?.code ?? null) : null, on_hand: 0, reserved: 0, available: 0 };
        r.reserved += m.kind === 'receipt' ? 0 : l.qty; r.available = r.on_hand - r.reserved;
        rows.set(k, r);
      }
    }
    return HttpResponse.json({ items: [...rows.values()] });
  }),
  // Contract 0.15.1595: pick list (read-only), lines that take stock out, bins are off in the mock.
  http.get(`${B}/warehouse/movements/:id/pick-list`, ({ params }) => {
    const g = guard(); if (g) return g;
    const m = (W().movements as unknown as { id: string; doc_no?: string | null; record_type?: string; kind: string; status: string; site_code?: string | null; store_id?: string | null; lines?: { item_id: string; item_code?: string; description?: string; uom?: string | null; qty: number }[] }[]).find((x) => x.id === params.id);
    if (!m) return HttpResponse.json({ type: 'about:blank', title: 'Not found', status: 404, code: 'not_found' }, { status: 404 });
    const lines = (m.lines ?? []).filter((l) => m.kind === 'issue' || l.qty < 0).map((l) => ({ item_id: l.item_id, item_code: l.item_code ?? '', description: l.description ?? '', uom: l.uom ?? null, qty: Math.abs(l.qty), bins: [] }));
    return HttpResponse.json({ movement_id: m.id, doc_no: m.doc_no ?? null, record_type: m.record_type ?? '', kind: m.kind, status: m.status, site_code: m.site_code ?? null, store_id: m.store_id ?? null, store_code: m.store_id ? (STORES.get(m.store_id)?.code ?? null) : null, bins_enabled: false, lines });
  }),
  http.post(`${B}/warehouse/stores`, async ({ request }) => saveStore(null, await request.json() as Record<string, unknown>)),
  http.put(`${B}/warehouse/stores/:id`, async ({ params, request }) => saveStore(String(params.id), await request.json() as Record<string, unknown>)),
  // Contract 0.15.1541: suppliers of an item.
  http.get(`${B}/warehouse/items/:id/suppliers`, ({ params }) => {
    const g = guard(); if (g) return g;
    const rows = [...(ITEM_SUP.get(String(params.id)) ?? new Map()).entries()].map(([pid, preferred]) => ({ supplier_party_id: pid, supplier: RMA_SUPPLIERS.find((x) => x.id === pid)?.name ?? pid, is_preferred: preferred, is_active: true }));
    return HttpResponse.json({ items: rows.sort((a, b) => Number(b.is_preferred) - Number(a.is_preferred)) });
  }),
  http.put(`${B}/warehouse/items/:id/suppliers/:pid`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { state?: string; reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    const id = String(params.id), pid = String(params.pid), m = ITEM_SUP.get(id) ?? new Map<string, boolean>();
    if (b.state === 'removed') m.delete(pid);
    else { if (b.state === 'preferred') for (const k of m.keys()) m.set(k, false); m.set(pid, b.state === 'preferred'); }
    ITEM_SUP.set(id, m);
    return HttpResponse.json({ item_id: id, supplier_party_id: pid, state: b.state });
  }),
  // Contract 0.15.342: reorder limits and supplier returns.
  // item 10 (migration 1491): bins per store are off by default
  http.get(`${B}/warehouse/bins`, () => HttpResponse.json({ enabled: false, items: [] })),
  http.get(`${B}/warehouse/reorder-limits`, ({ request }) => {
    const g = guard(); if (g) return g;
    const below = new URL(request.url).searchParams.get('below') === 'true';
    const rows = [...LIMITS.entries()].flatMap(([id, l]) => {
      const st = W().stock.find((x) => x.item_id === id), it = W().items.find((x) => x.id === id);
      if (!it) return [];
      const available = st?.available ?? 0;
      return [{ item_id: id, item_code: it.code, item_name: it.name_en, uom: null, reorder_level: l.level, reorder_qty: l.qty, max_level: l.max ?? null, available, below_reorder: available <= l.level, version: l.n }];
    });
    return HttpResponse.json({ items: rows.filter((r) => !below || r.below_reorder) });
  }),
  http.put(`${B}/warehouse/reorder-limits/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { reorder_level: number | null; reorder_qty?: number | null; reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    const id = String(params.id), cur = LIMITS.get(id);
    if (b.reorder_level === null) LIMITS.delete(id); else LIMITS.set(id, { level: b.reorder_level, qty: b.reorder_qty ?? null, max: cur?.max ?? null, n: (cur?.n ?? 0) + 1 });
    return HttpResponse.json({ item_id: id, reorder_level: b.reorder_level, reorder_qty: b.reorder_qty ?? null, version: (cur?.n ?? 0) + 1 });
  }),
  http.put(`${B}/warehouse/reorder-max/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { max_level: number | null; reason?: string };
    const id = String(params.id), cur = LIMITS.get(id);
    if (!cur) return problem(404, 'not_found', 'Not found');
    if (!b.reason || b.reason.trim().length < 3 || (b.max_level !== null && b.max_level < cur.level)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/max_level', code: 'out_of_range' }] });
    LIMITS.set(id, { ...cur, max: b.max_level, n: cur.n + 1 });
    return HttpResponse.json({ item_id: id, max_level: b.max_level, version: cur.n + 1 });
  }),
  http.get(`${B}/warehouse/rma`, ({ request }) => {
    const g = guard(); if (g) return g;
    const st = new URL(request.url).searchParams.get('status');
    return HttpResponse.json({ items: RMAS.filter((r) => !st || r.status === st) });
  }),
  http.get(`${B}/warehouse/rma/suppliers`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: RMA_SUPPLIERS }); }),
  http.get(`${B}/warehouse/rma/prefill`, ({ request }) => {
    const g = guard(); if (g) return g;
    const item = new URL(request.url).searchParams.get('item_id');
    const last = RMAS.find((r) => r.item_id === item);
    return HttpResponse.json({ movement: item ? { movement_id: '00000000-0000-4000-8000-0000000000b1', qty: 3, at: '2026-11-26T09:00:00Z' } : null, supplier: last?.supplier ?? null, supplier_party_id: last?.supplier_party_id ?? null });
  }),
  http.post(`${B}/warehouse/rma`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { item_id: string; qty: number; supplier?: string; reason: string; supplier_party_id?: string | null; movement_id?: string | null };
    const party = b.supplier_party_id ? RMA_SUPPLIERS.find((x) => x.id === b.supplier_party_id) : undefined;
    if (b.supplier_party_id && !party) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/supplier_party_id', code: 'unknown_supplier' }] });
    const sup = (b.supplier ?? '').trim() || party?.name || '';
    const it = W().items.find((x) => x.id === b.item_id);
    if (!it || !(b.qty > 0) || !sup || (b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/item_id', code: 'invalid' }] });
    const r = { id: `00000000-0000-4000-8000-${String(RMAS.length + 1).padStart(12, '0')}`, rma_no: `RMA-${String(RMAS.length + 1).padStart(5, '0')}`, item_id: it.id, item_code: it.code, item_name: it.name_en, qty: b.qty, supplier: sup, supplier_party_id: party?.id ?? null, status: 'sent', reason: b.reason, movement_id: b.movement_id ?? null, sent_on: '2026-11-27', resolved_on: null, resolution_note: null, version: 1, created_at: '2026-11-27T10:00:00Z' } as (typeof RMAS)[number];
    RMAS.unshift(r);
    return HttpResponse.json(r, { status: 201 });
  }),
  http.post(`${B}/warehouse/rma/:id/status`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const r = RMAS.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'Unknown RMA');
    const b = (await request.json()) as { status: string };
    const ok = (r.status === 'sent' && ['replaced', 'credited', 'rejected'].includes(b.status)) || (['replaced', 'credited', 'rejected'].includes(r.status) && b.status === 'closed');
    if (!ok) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/status', code: 'bad_transition' }] });
    r.status = b.status; r.version += 1;
    return HttpResponse.json(r);
  }),
  http.get(`${B}/number-sequences`, () => {
    const g = guard(); if (g) return g;
    const seq = (key: string, record_type: string | null, form_kind: string | null, region_id: number | null, pattern: string) =>
      ({ key, record_type, form_kind, region_id, region_code: region_id ? 'TR' : null, pattern, reset: 'yearly', next_value: 1, next_preview: pattern.replace('{REGION}', 'TR').replace('{YYYY}', '2026').replace('{SEQ:4}', '0001'), last_issued: null, last_issued_at: null, is_active: true, version: 1, updated_at: '2026-11-04T08:00:00Z' });
    const base = [seq('DN-CW-TR', 'cw_dn', 'dn', 1, 'DN-CW-{REGION}-{YYYY}-{SEQ:4}'), seq('RN-CW-TR', 'cw_rn', 'rn', 1, 'RN-CW-{REGION}-{YYYY}-{SEQ:4}'), seq('PL-WH', 'pl', null, null, 'PL-WH-{YYYY}-{SEQ:4}')];
    return HttpResponse.json({ items: base.map((s) => ({ ...s, ...(SEQ_EDITS.get(s.key) ?? {}) })) });
  }),
  http.patch(`${B}/number-sequences/:key`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as Record<string, unknown>;
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    if (b.pattern !== undefined && !/\{SEQ:[1-9]\}/.test(String(b.pattern))) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/pattern', code: 'invalid' }] });
    const { reason: _r, ...rest } = b; void _r;
    const key = String(params.key), cur = SEQ_EDITS.get(key) ?? {};
    const version = ((cur.version as number | undefined) ?? 1) + 1;
    const next = { ...cur, ...rest, version };
    if (rest.pattern !== undefined) (next as Record<string, unknown>).next_preview = String(rest.pattern).replace('{REGION}', 'TR').replace('{YYYY}', '2026').replace('{SEQ:4}', '0001');
    SEQ_EDITS.set(key, next);
    return HttpResponse.json({ key, ...next });
  }),
  // Contract 0.13.1 (Q270): a quarantine exit is a pending document that holds its quantity; L2 approves it in the register (not mocked here).
  http.post(`${B}/warehouse/quarantine-exits`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { exit_kind?: string; reason?: string; lines?: { item_id: string; qty: number; serials?: string[] }[] };
    if (!['repaired', 'written_off', 'returned_to_supplier'].includes(b.exit_kind ?? '')) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/exit_kind', code: 'not_in_list' }] });
    const e = bad(b as Body); if (e) return e;
    const lines = b.lines ?? [];
    if (!lines.length) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/lines', code: 'required' }] });
    for (const [i, l] of lines.entries()) {
      const s = W().stock.find((x) => x.item_id === l.item_id);
      if (!s) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/lines/${i}/item_id`, code: 'unknown_item' }] });
      if (!(l.qty > 0)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/lines/${i}/qty`, code: 'not_positive' }] });
      const free = (s.quarantine ?? 0) - (s.quarantine_pending ?? 0);
      if (l.qty > free) return problem(422, 'insufficient_stock', `Not enough quarantined stock: ${free} can leave quarantine.`, { errors: [{ path: `/lines/${i}/qty`, code: 'insufficient_quarantine', message: `In quarantine: ${free}` }] });
    }
    for (const l of lines) { const s = W().stock.find((x) => x.item_id === l.item_id)!; s.quarantine_pending = (s.quarantine_pending ?? 0) + l.qty; }
    const n = W().movements.length + 1;
    const mvt = {
      id: uid(`wh-exit-${n}`), doc_no: `${b.exit_kind === 'returned_to_supplier' ? 'DN-SUP-WH' : 'ADJ-WH'}-2026-${String(n).padStart(4, '0')}`, record_type: b.exit_kind === 'returned_to_supplier' ? 'sup_dn' : 'adj',
      kind: 'quarantine_exit', exit_kind: b.exit_kind, exit_reason: b.reason, status: 'pending', site_id: null, site_code: null, register_record_id: uid(`wh-exit-rec-${n}`), reserved: false, version: 1, doc_no_locked: false, sequence_key: null, doc_date: '2026-11-04',
      lines: lines.map((l) => ({ item_id: l.item_id, item_code: W().stock.find((x) => x.item_id === l.item_id)!.item_code, qty: l.qty })), created_by: { id: uid('user-pm'), display_name: 'Demo User 01' }, created_at: '2026-11-04T08:00:00Z', posted_at: null,
    } as never as (typeof W extends () => infer R ? R : never)['movements'][number];
    W().movements.push(mvt);
    return HttpResponse.json(mvt, { status: 201, ...tag(1) });
  }),
  http.get(`${B}/warehouse/gate-log`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams, site = u.get('site_id'), dir = u.get('direction');
    const items = GATE_LOG.filter((x) => (!site || x.site_id === site) && (!dir || x.direction === dir));
    return HttpResponse.json({ items, page: { limit: items.length, next_cursor: null } });
  }),
  http.post(`${B}/warehouse/gate-log`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { movement_id?: string; direction?: string; vehicle?: string; driver?: string; note?: string };
    const mv = W().movements.find((m) => m.id === b.movement_id);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['movement_id', 'direction', 'vehicle', 'driver', 'note', 'passed_at'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_field' });
    if (!mv || mv.status !== 'posted') errs.push({ path: '/movement_id', code: 'not_found' });
    if (b.direction !== 'in' && b.direction !== 'out') errs.push({ path: '/direction', code: 'not_in_list' });
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    const row = { id: uid('gate'), movement_id: mv!.id, direction: b.direction as 'in' | 'out', site_id: mv!.site_id ?? siteMeta(1).id, region_id: 1, vehicle: b.vehicle ?? null, driver: b.driver ?? null, note: b.note ?? null, passed_at: new Date().toISOString(), record_type: mv!.record_type!, doc_no: mv!.doc_no ?? null, site_code: mv!.site_code ?? null };
    GATE_LOG.unshift(row);
    return HttpResponse.json(row, { status: 201 });
  }),
  http.get(`${B}/warehouse/demand`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ days: 90, planned_sites: 0, items: [] });
  }),
  // Contract 0.15.3822: a receipt (PL or OPEN); a line may carry lots while the lots option is on (422 lots_off otherwise), adding up to at most the line quantity.
  http.post(`${B}/warehouse/movements`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as { record_type?: string; doc_no?: string; lines?: { item_id: string; qty: number; lots?: { lot_no: string; expiry_date?: string | null; qty: number }[] }[] };
    if (!['pl', 'open'].includes(b.record_type ?? '')) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/record_type', code: 'not_in_list' }] });
    const lines = b.lines ?? [];
    if (!lines.length) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/lines', code: 'required' }] });
    for (const [i, l] of lines.entries()) {
      if (l.lots?.length && !whLotsEnabled()) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/lines/${i}/lots`, code: 'lots_off' }] });
      if ((l.lots ?? []).reduce((a2, x) => a2 + x.qty, 0) > l.qty) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/lines/${i}/lots`, code: 'out_of_range' }] });
    }
    const n = W().movements.length + 1;
    const mvt = { id: uid(`wh-rc-${n}`), doc_no: b.doc_no ?? `${(b.record_type ?? 'pl').toUpperCase()}-WH-2026-${String(n).padStart(4, '0')}`, record_type: b.record_type, kind: 'receipt', status: 'pending', site_id: null, site_code: null, register_record_id: uid(`wh-rc-rec-${n}`), reserved: false, version: 1, doc_no_locked: false, sequence_key: null, doc_date: '2026-11-04',
      lines: lines.map((l) => ({ item_id: l.item_id, item_code: W().stock.find((x) => x.item_id === l.item_id)?.item_code ?? '', qty: l.qty, lots: l.lots ?? [] })), created_by: { id: uid('user-pm'), display_name: 'Demo User 01' }, created_at: new Date().toISOString(), posted_at: null,
    } as never as (typeof W extends () => infer R ? R : never)['movements'][number];
    W().movements.push(mvt);
    return HttpResponse.json(mvt, { status: 201 });
  }),
  http.get(`${B}/warehouse/movements`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams, status = u.get('status'), kind = u.get('kind');
    return page(W().movements.filter((m) => (!status || m.status === status) && (!kind || m.kind === kind)));
  }),

  http.get(`${B}/as-built/items`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams, sec = u.get('section'), q = u.get('q') ?? '';
    return HttpResponse.json({ items: W().asBuilt.filter((x) => (u.get('include_inactive') === 'true' || x.is_active) && (!sec || x.section === sec) && has(q, x.code, x.name_en)) });
  }),
  http.post(`${B}/as-built/items`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const b = (await request.json()) as Body & { code: string; section: 'cw' | 'te'; name_en: string; unit?: string };
    const e = bad(b); if (e) return e;
    if (W().asBuilt.some((x) => x.code === b.code)) return problem(409, 'duplicate', 'Item code already exists');
    const { reason: _r, ...rest } = b; void _r;
    const row = { sort_order: 99, is_active: true, unit: 'pcs', ...rest, id: uid(`asb-${b.code}`), field_code: `q_${b.code.toLowerCase()}`, version: 1 } as (typeof W extends () => infer R ? R : never)['asBuilt'][number];
    W().asBuilt.push(row);
    return HttpResponse.json(row, { status: 201, ...tag(1) });
  }),
  http.patch(`${B}/as-built/items/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!admin()) return problem(403, 'forbidden', 'Not allowed');
    const it = W().asBuilt.find((x) => x.id === params.id);
    if (!it) return problem(404, 'not_found', 'Item not found');
    const s = stale(request, it.version); if (s) return s;
    const b = (await request.json()) as Body;
    const e = bad(b); if (e) return e;
    if (it.code === 'TE_ANT' && 'unit' in b && b.unit !== it.unit) return problem(422, 'item_in_use', 'Records already hold values for this item');
    const { reason: _r, ...rest } = b; void _r;
    Object.assign(it, rest, { version: it.version + 1 });
    return HttpResponse.json(it, tag(it.version));
  }),
];
