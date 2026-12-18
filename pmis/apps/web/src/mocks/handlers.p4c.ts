// MSW handlers of work package P4c (contract 0.12.11, migration 0063): the HLC purchase requests of an HLC record (Q150), the Dismantle order picker
// (Q114), the one-time migration of the legacy HLC requests (Q139) and the GECOL order warnings (Q151). Synthetic data; the rules mirror the database.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { REGISTER_DEFS, recId, type MockRecord } from './registersData';

const ORDER_LINKS: Record<string, string> = { warehouse: 'procurement_order_id', issues: 'procurement_order_id', quality: 'procurement_order_id', change_control: 'procurement_order_id', car_dispatcher: 'procurement_record_id', financial_advances: 'procurement_record_id', invoices: 'procurement_record_id' };
import { db, save, stepUpValid, viewer } from './db';
import { guard, problem, stepUp } from './handlers';
import { toRecord } from './handlers.registers';
import { dismantleOrders, gecolCfg } from './p4cData';
import { siteIndex, siteMeta } from './sites';

const B = API_BASE;
const R = () => db().reg;
const isAdmin = () => viewer()?.key === 'pm';
const fields = (...errors: { path: string; code: string }[]) => problem(422, 'validation_failed', 'Validation failed', { errors });
const body = async <T,>(r: Request) => ((await r.json().catch(() => ({}))) ?? {}) as T;
const ifMatch = (req: Request, v: number) => {
  const h = req.headers.get('If-Match');
  if (!h) return problem(428, 'precondition_required', 'If-Match is required');
  return Number(h.replace(/"/g, '')) === v ? null : problem(412, 'precondition_failed', 'Changed by someone else; reload');
};
const gecolDates = () => (REGISTER_DEFS.find((d) => d.register_key === 'gecol')?.fields ?? []).filter((f) => f.type === 'date');
const gecolJson = () => {
  const c = gecolCfg();
  return { enabled: c.enabled, chains: c.chains, billing_after: c.billing_after, version: c.version, updated_at: null, updated_by: null,
    fields: gecolDates().map((f) => ({ code: f.code, label_en: f.label_en, label_ar: f.label_ar ?? null })) };
};

const deriveSeed = () => ({ version: 1, rules: [
  { key: 'gecol_procurement_contractor', enabled: true, target_register: 'gecol', output: 'procurement_contractor', source_register: 'procurement', source: 'external_party', link_field: null },
  { key: 'hlc_procurement_contractor', enabled: true, target_register: 'hlc', output: 'procurement_contractor', source_register: 'procurement', source: 'external_party', link_field: 'procurement_record_id', site_fallback: true },
] as Record<string, unknown>[] });
const deriveCfg = () => ((db().cfg as { deriveRules?: ReturnType<typeof deriveSeed> }).deriveRules ??= deriveSeed());
const deriveJson = () => {
  const c = deriveCfg();
  return { rules: c.rules, version: c.version, updated_at: null, updated_by: null,
    registers: REGISTER_DEFS.map((d) => ({ register_key: d.register_key, fields: d.fields.map((f) => ({ code: f.code, label_en: f.label_en, label_ar: f.label_ar ?? null })) })) };
};


// ------------------------------------------------- WH-2: order lines and the derived received status (migration 1484, contract 0.15.1484)
// The lines live in the order record's data as the JSON string of the field order_lines (a register_fields text row, no table). The received
// status is derived: approved PL receipts against the order count as received, receipts in review or approval as pending. A receipt record
// carries its lines in data.lines ([{ item_code, qty }]), mirroring wh_movement_lines.
type OrderLine = { item_code: string; qty: number; unit?: string; name?: string; [k: string]: unknown };
const parseLines = (raw: unknown): OrderLine[] => {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(v)) return [];
    return v.filter((l): l is OrderLine => !!l && typeof l === 'object' && typeof (l as OrderLine).item_code === 'string' && typeof (l as OrderLine).qty === 'number');
  } catch { return []; }
};
const orderLineStatus = (o: MockRecord) => {
  const lines = parseLines(o.data.order_lines);
  const receipts = R().records.filter((w: MockRecord) => w.register_key === 'warehouse' && w.record_type === 'pl' && w.state !== 'voided' && w.data.procurement_order_id === o.entity_id);
  const sum = (states: string[], code: string) => receipts.filter((w) => states.includes(w.state)).reduce((a, w) => a + parseLines(w.data.lines).filter((l) => l.item_code === code).reduce((x, l) => x + l.qty, 0), 0);
  const rows = lines.map((l) => {
    const received = sum(['approved'], l.item_code), pending = sum(['in_review', 'in_approval'], l.item_code);
    return { item_code: l.item_code, name: l.name ?? null, unit: l.unit ?? null, ordered: l.qty, received, pending, open: l.qty - received };
  });
  const status = rows.some((r) => r.open < 0) ? 'over_received' : rows.length > 0 && rows.every((r) => r.open <= 0) ? 'received' : rows.some((r) => r.received > 0) ? 'partially_received' : 'not_received';
  return { lines: rows, status, version: o.version, state: o.state };
};
const findOrder = (eid: unknown) => R().records.find((o: MockRecord) => o.register_key === 'procurement' && o.entity_id === eid && o.state !== 'voided');
const readySeed = () => ({ version: 0, rules: [
  { key: 'procurement_hlc_ready', enabled: true, source_register: 'procurement', when: { field: 'scope', equals: 'HLC' }, target_register: 'hlc', message_key: 'hlc_ready' },
  { key: 'procurement_warehouse_ready', enabled: false, source_register: 'procurement', when: null, target_register: 'warehouse', message_key: 'generic' },
] as Record<string, unknown>[] });
const readyCfg = () => ((db().cfg as { readyNotify?: ReturnType<typeof readySeed> }).readyNotify ??= readySeed());
const readyJson = () => {
  const c = readyCfg();
  return { rules: c.rules, version: c.version, updated_at: null, updated_by: null,
    registers: REGISTER_DEFS.map((d) => ({ register_key: d.register_key, name_en: d.name_en, name_ar: d.name_ar ?? null, fields: d.fields.map((f) => ({ code: f.code, label_en: f.label_en, label_ar: f.label_ar ?? null })) })) };
};

export const p4cHandlers = [
  http.put(`${B}/registers/hlc/records/:id/purchase-requests`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const r = R().records.find((x) => x.id === params.id && x.register_key === 'hlc');
    if (!r) return problem(404, 'not_found', 'Record not found');
    const m = ifMatch(request, r.version); if (m) return m;
    if (r.state !== 'entry') return problem(409, 'invalid_transition', 'The purchase requests are named while the record is in entry.');
    if (!toRecord(r).allowed_actions?.includes('edit')) return problem(403, 'not_eligible_holder', 'You do not hold the entry level');
    const b = await body<{ procurement_entity_ids?: unknown }>(request);
    if (!Array.isArray(b.procurement_entity_ids) || b.procurement_entity_ids.length > 20) return fields({ path: '/procurement_entity_ids', code: 'invalid' });
    const ids = [...new Set(b.procurement_entity_ids as string[])];
    const bad = ids.map((e, i) => [e, i] as const).filter(([e]) => !R().records.some((x) => x.entity_id === e && x.register_key === 'procurement' && x.site_index === r.site_index && x.data.scope === 'HLC' && x.state !== 'voided'));
    if (bad.length) return fields(...bad.map(([, i]) => ({ path: `/procurement_entity_ids/${i}`, code: 'not_hlc_pr' })));
    r.pr_links = ids; r.version += 1; r.updated_at = new Date().toISOString(); save();
    return HttpResponse.json(toRecord(r), { headers: { ETag: `"${r.version}"` } });
  }),

  // L8: the relations map of a site (the demo has no declared link; a test overrides it)
  http.get(`${B}/registers/site-relations/:site_id`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ nodes: [], edges: [] });
  }),

  // D60 phase 3: the Linked records of a site (the demo groups the site's mock records by register; links are the order links of the mock declaration)
  http.get(`${B}/registers/site-linked/:site_id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const si = siteIndex(String(params.site_id));
    const by = new Map<string, MockRecord[]>();
    for (const o of R().records as MockRecord[]) { if (si !== null && o.site_index === si && o.state !== 'voided') by.set(o.register_key, [...(by.get(o.register_key) ?? []), o]); }
    const items = [...by.entries()].map(([key, rows]) => ({
      register_key: key, name_en: REGISTER_DEFS.find((d: { register_key: string }) => d.register_key === key)?.name_en ?? key, name_ar: null, count: rows.length, linked: !!ORDER_LINKS[key],
      items: rows.slice(0, 10).map((o) => {
        const target = ORDER_LINKS[key] ? (R().records as MockRecord[]).find((p) => p.entity_id === o.data[ORDER_LINKS[key]!] && p.register_key === 'procurement') : undefined;
        return { entity_id: o.entity_id, record_id: o.id, state: o.state, title: String(o.data.po_wo_no ?? o.data.doc_no ?? o.data.pr_no ?? o.entity_id).slice(0, 40),
          links: target ? [{ field: ORDER_LINKS[key]!, target_register: 'procurement', entity_id: target.entity_id, label: String(target.data.po_wo_no ?? target.data.pr_no ?? '') }] : [] };
      }),
    }));
    return HttpResponse.json({ items });
  }),

  // D60: the declared links of a register and the generic picker (the demo declares none; a test overrides them)
  http.get(`${B}/registers/links/orphans`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: [] });
  }),
  http.get(`${B}/registers/:key/links`, ({ params }) => {
    const g = guard(); if (g) return g;
    const key = String(params.key);
    const items: { field: string; target_register: string; target_record_type: string | null; same_site: boolean; enforce: boolean }[] = [];
    if (ORDER_LINKS[key]) items.push({ field: ORDER_LINKS[key]!, target_register: 'procurement', target_record_type: null, same_site: key !== 'car_dispatcher', enforce: false });
    if (key === 'financial_advances') items.push({ field: 'advance_id', target_register: 'financial_advances', target_record_type: 'advance', same_site: true, enforce: false });
    return HttpResponse.json({ items });
  }),
  http.get(`${B}/registers/links/health`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: [] });
  }),
  http.get(`${B}/registers/:key/link-derive/:field`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ fills: [] });
  }),
  http.get(`${B}/registers/:key/link-suggest/:field`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: [] });
  }),
  http.get(`${B}/registers/:key/save-warnings`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ warnings: [] });
  }),
  http.get(`${B}/registers/:key/link-options/:field`, ({ request, params }) => {
    const g = guard(); if (g) return g;
    const site = new URL(request.url).searchParams.get('site_id');
    const si = site ? siteIndex(site) : null;
    if (params.field === 'advance_id') {
      const items = R().records.filter((o: MockRecord) => o.register_key === 'financial_advances' && o.record_type === 'advance' && o.state === 'approved' && ['disbursed', 'settlement_in_progress'].includes(String(o.data.advance_state)) && (si === null || o.site_index === si))
        .map((o: MockRecord) => ({ entity_id: o.entity_id, record_id: o.id, label: [o.data.advance_kind, o.data.disbursed_date].filter(Boolean).join(' · ') || o.entity_id.slice(0, 8) }));
      return HttpResponse.json({ items });
    }
    const items = R().records
      .filter((o: MockRecord) => o.register_key === 'procurement' && o.state === 'approved' && !/^\s*cancel/i.test(String(o.data.order_status ?? '')) && (si === null || o.site_index === si))
      .map((o: MockRecord) => ({ entity_id: o.entity_id, record_id: o.id, label: `${o.data.po_wo_no ?? o.data.pr_no ?? String(o.entity_id).slice(0, 8)} · ${(o.external_party as { name?: string } | null)?.name ?? 'No contractor'}` }));
    return HttpResponse.json({ items });
  }),

  // 0181: the picker of a warehouse receipt and the receipts against an order
  http.get(`${B}/registers/:key/order-options`, ({ request, params }) => {
    if (!['warehouse', 'car_dispatcher', 'financial_advances', 'issues', 'quality'].includes(String(params.key))) return undefined;
    const g = guard(); if (g) return g;
    const site = new URL(request.url).searchParams.get('site_id');
    const si = site ? siteIndex(site) : null;
    const items = R().records
      .filter((o: MockRecord) => o.register_key === 'procurement' && o.state === 'approved' && !/^\s*cancel/i.test(String(o.data.order_status ?? '')) && (si === null || o.site_index === si))
      .map((o: MockRecord) => ({ entity_id: o.entity_id, record_id: o.id, scope: o.data.scope, pr_no: o.data.pr_no, po_wo_no: o.data.po_wo_no, po_wo_date: o.data.po_wo_date, order_status: o.data.order_status, external_party: o.external_party ?? null }));
    return HttpResponse.json({ items });
  }),
  http.get(`${B}/registers/issues/risk-options`, () => {
    const g = guard(); if (g) return g;
    const items = R().records.filter((o: MockRecord) => o.register_key === 'risks' && o.state !== 'voided')
      .map((o: MockRecord) => ({ entity_id: o.entity_id, record_id: o.id, risk_id: o.data.risk_id, statement: o.data.risk_statement, status: o.data.status, state: o.state }));
    return HttpResponse.json({ items });
  }),
  http.get(`${B}/registers/risks/:entity_id/issues`, ({ params }) => {
    const g = guard(); if (g) return g;
    const items = R().records.filter((o: MockRecord) => o.register_key === 'issues' && o.state !== 'voided' && o.data.risk_entity_id === params.entity_id)
      .map((o: MockRecord) => ({ entity_id: o.entity_id, record_id: o.id, state: o.state, pending_issue: o.data.pending_issue, issue_status: o.data.issue_status, raised_date: o.data.raised_date }));
    return HttpResponse.json({ items });
  }),
  http.get(`${B}/registers/procurement/:entity_id/order-lines`, ({ params }) => {
    const g = guard(); if (g) return g;
    const o = findOrder(params.entity_id);
    if (!o) return problem(404, 'not_found', 'The order does not exist or is not visible to you.');
    return HttpResponse.json(orderLineStatus(o));
  }),
  http.put(`${B}/registers/procurement/:entity_id/order-lines`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const o = findOrder(params.entity_id);
    if (!o) return problem(404, 'not_found', 'The order does not exist or is not visible to you.');
    const im = ifMatch(request, o.version); if (im) return im;
    if (o.state !== 'entry') return problem(409, 'invalid_transition', 'Only a draft order can change its lines.');
    const b = await body<{ reason?: string; lines?: unknown }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const lines = parseLines(b.lines);
    if (!Array.isArray(b.lines) || lines.length !== (b.lines as unknown[]).length) return fields({ path: '/lines', code: 'invalid' });
    if (lines.length > 40) return fields({ path: '/lines', code: 'too_many' });
    const codes = db().wh.items.map((i) => i.code);
    const bad = lines.map((l, i) => [l, i] as const).filter(([l]) => !codes.includes(l.item_code));
    if (bad.length) return fields(...bad.map(([, i]) => ({ path: `/lines/${i}/item_code`, code: 'unknown_item' })));
    if (lines.some((l) => !(l.qty > 0))) return fields({ path: '/lines', code: 'invalid' });
    if (new Set(lines.map((l) => l.item_code)).size !== lines.length) return fields({ path: '/lines', code: 'duplicate' });
    o.data = { ...o.data, order_lines: JSON.stringify(lines) };
    o.version += 1;
    save();
    return HttpResponse.json(orderLineStatus(o));
  }),

  http.get(`${B}/registers/procurement/:entity_id/receipts`, ({ params }) => {
    const g = guard(); if (g) return g;
    const items = R().records
      .filter((o: MockRecord) => o.register_key === 'warehouse' && o.state !== 'voided' && o.data.procurement_order_id === params.entity_id)
      .map((o: MockRecord) => ({ entity_id: o.entity_id, record_id: o.id, record_type: o.record_type, state: o.state, doc_no: o.data.doc_no, doc_date: o.data.doc_date, txn_status: o.data.txn_status, lines: 0, qty: 0 }));
    return HttpResponse.json({ items });
  }),

  http.get(`${B}/registers/dismantle/order-options`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams;
    const site = u.get('site_id'), part = u.get('record_type') ?? '';
    const si = site ? siteIndex(site) : -1;
    if (!['cw', 'te'].includes(part)) return fields({ path: '/record_type', code: 'invalid' });
    if (si === null || si < 0) return problem(404, 'not_found', 'The site does not exist or is not visible to you.');
    const items = dismantleOrders(R().records, si, part).map((o: MockRecord) => ({
      entity_id: o.entity_id, record_id: o.id, scope: o.data.scope, delivery: o.data.delivery, pr_no: o.data.pr_no, po_wo_no: o.data.po_wo_no, po_wo_date: o.data.po_wo_date,
      order_status: o.data.order_status, external_party: o.external_party ?? null,
    }));
    return HttpResponse.json({ items });
  }),

  http.get(`${B}/registers/dismantle/rn-options`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams;
    const part = u.get('record_type') ?? '';
    if (!['cw', 'te'].includes(part) || !u.get('site_id')) return fields({ path: '/record_type', code: 'invalid' });
    return HttpResponse.json({ items: [] });
  }),

  http.post(`${B}/registers/hlc/legacy-migration`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You need administer on procurement.');
    const b = await body<{ dry_run?: unknown; reason?: string }>(request);
    if (typeof b.dry_run !== 'boolean') return fields({ path: '/dry_run', code: 'required' });
    if (!b.dry_run && (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!b.dry_run && !stepUpValid()) return stepUp();
    const legacy = R().records.filter((x) => x.register_key === 'hlc' && x.state !== 'voided' && (x.data.request_no || x.data.request_date));
    const counts = { create: 0, duplicate: 0, already_migrated: 0 };
    const moved = ((R() as { legacyMoved?: Record<string, string> }).legacyMoved ??= {});   // legacy HLC entity -> the Procurement record (hlc_legacy_migrations)
    const items = legacy.map((h) => {
      const m = siteMeta(h.site_index!), no = h.data.request_no as string | undefined;
      const mig = moved[h.entity_id];
      const dup = no ? R().records.find((p) => p.register_key === 'procurement' && p.site_index === h.site_index && p.data.scope === 'HLC' && String(p.data.pr_no ?? '').trim().toLowerCase() === no.trim().toLowerCase()) : undefined;
      const outcome: 'create' | 'duplicate' | 'already_migrated' = mig ? 'already_migrated' : dup ? 'duplicate' : 'create';
      let pid = mig ?? dup?.id;
      counts[outcome] += 1;
      if (!b.dry_run && outcome !== 'already_migrated') {
        if (outcome === 'create') {
          const id = recId(++R().seq), now = new Date().toISOString();
          R().records.unshift({ id, entity_id: id, version_no: 1, register_key: 'procurement', record_type: 'pr', site_index: h.site_index, state: 'entry', current_level: 1, levels_required: 2,
            data: { scope: 'HLC', ...(no ? { pr_no: no } : {}), ...(h.data.request_date ? { pr_date: h.data.request_date } : {}), remark: 'Migrated from the legacy HLC request of the HLC register (Q139): complete it and submit it.' },
            version: 1, return_count: 0, last_return_note: null, created_by: viewer()!.employee_id ?? '9999', created_at: now, updated_at: now, steps: [] });
          pid = id;
        }
        moved[h.entity_id] = pid!;
      }
      return { hlc_record_id: h.id, hlc_entity_id: h.entity_id, site_id: m.id, site_code: m.code, region_id: m.region_id, request_no: no, request_date: h.data.request_date as string | undefined, outcome, ...(pid ? { procurement_record_id: pid } : {}) };
    });
    save();
    return HttpResponse.json({ dry_run: b.dry_run, items, counts });
  }),

  http.get(`${B}/settings/gecol-order-warnings`, () => { const g = guard(); if (g) return g; const j = gecolJson(); return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } }); }),
  http.put(`${B}/settings/gecol-order-warnings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const m = ifMatch(request, gecolCfg().version); if (m) return m;
    const b = await body<{ reason?: string; enabled?: unknown; chains?: unknown; billing_after?: unknown } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['reason', 'enabled', 'chains', 'billing_after'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    const dates = gecolDates().map((f) => f.code);
    if (!Array.isArray(b.chains) || b.chains.length > 10) errs.push({ path: '/chains', code: 'invalid' });
    else (b.chains as unknown[]).forEach((c, i) => {
      if (!Array.isArray(c) || c.length < 2 || c.length > 20) { errs.push({ path: `/chains/${i}`, code: 'invalid' }); return; }
      c.forEach((x, j) => { if (typeof x !== 'string' || !dates.includes(x)) errs.push({ path: `/chains/${i}/${j}`, code: 'unknown_field' }); else if (c.indexOf(x) !== j) errs.push({ path: `/chains/${i}/${j}`, code: 'duplicate' }); });
    });
    if (b.billing_after !== null && b.billing_after !== undefined && (typeof b.billing_after !== 'string' || !dates.includes(b.billing_after) || b.billing_after === 'billing_conversion_date')) errs.push({ path: '/billing_after', code: 'unknown_field' });
    if (errs.length) return fields(...errs);
    const c = gecolCfg();
    Object.assign(c, { enabled: b.enabled as boolean, chains: b.chains as string[][], billing_after: (b.billing_after as string | null) ?? null, version: c.version + 1 });
    save();
    const j = gecolJson();
    return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } });
  }),
  http.get(`${B}/settings/ready-notify`, () => { const g = guard(); if (g) return g; const j = readyJson(); return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } }); }),
  http.put(`${B}/settings/ready-notify`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const m = ifMatch(request, readyCfg().version); if (m) return m;
    const b = await body<{ reason?: string; rules?: Record<string, unknown>[] } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['reason', 'rules'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    const keys: string[] = REGISTER_DEFS.map((d) => d.register_key);
    if (!Array.isArray(b.rules) || b.rules.length > 40) errs.push({ path: '/rules', code: 'invalid' });
    else b.rules.forEach((r, i) => {
      if (!keys.includes(String(r.source_register))) errs.push({ path: `/rules/${i}/source_register`, code: 'unknown_register' });
      if (!keys.includes(String(r.target_register))) errs.push({ path: `/rules/${i}/target_register`, code: 'unknown_register' });
      else if (r.source_register === r.target_register) errs.push({ path: `/rules/${i}/target_register`, code: 'same_register' });
      if (b.rules!.findIndex((x) => x.key === r.key) !== i) errs.push({ path: `/rules/${i}/key`, code: 'duplicate' });
    });
    if (errs.length) return fields(...errs);
    const c = readyCfg();
    Object.assign(c, { rules: b.rules as Record<string, unknown>[], version: c.version + 1 });
    save();
    const j = readyJson();
    return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } });
  }),
  http.get(`${B}/settings/derive-rules`, () => { const g = guard(); if (g) return g; const j = deriveJson(); return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } }); }),
  http.put(`${B}/settings/derive-rules`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const m = ifMatch(request, deriveCfg().version); if (m) return m;
    const b = await body<{ reason?: string; rules?: Record<string, unknown>[] } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['reason', 'rules'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    const keys: string[] = REGISTER_DEFS.map((d) => d.register_key);
    if (!Array.isArray(b.rules) || b.rules.length > 60) errs.push({ path: '/rules', code: 'invalid' });
    else b.rules.forEach((r, i) => {
      if (!keys.includes(String(r.target_register))) errs.push({ path: `/rules/${i}/target_register`, code: 'unknown_register' });
      if (!keys.includes(String(r.source_register))) errs.push({ path: `/rules/${i}/source_register`, code: 'unknown_register' });
      else if (r.source_register === r.target_register) errs.push({ path: `/rules/${i}/source_register`, code: 'same_register' });
      if (b.rules!.findIndex((x) => x.key === r.key) !== i) errs.push({ path: `/rules/${i}/key`, code: 'duplicate' });
    });
    if (errs.length) return fields(...errs);
    const c = deriveCfg();
    Object.assign(c, { rules: b.rules as Record<string, unknown>[], version: c.version + 1 });
    save();
    const j = deriveJson();
    return HttpResponse.json(j, { headers: { ETag: `"${j.version}"` } });
  }),
];
