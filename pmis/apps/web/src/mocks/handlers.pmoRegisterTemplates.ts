// MSW handlers of the PMO register templates (contract 0.15.10423). Like the real API: the shipped defaults are seeded
// (the same fixed ids and rows as migration 10423), the default of a register is its organisation template, a shipped
// template can be edited but never hidden, and applying a template creates one record per row through the register's
// normal create path. The state is per mock database.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import {
  CONTENT_LIBRARY_SEED, type ContentLibrarySettings, type PmoRegisterTemplate, type PmoRegisterTemplateList,
} from '@/api/pmoRegisterTemplates';
import { visibleData } from '@/lib/registerForms';
import { db, save, viewer, type Db } from './db';
import { guard, problem } from './handlers';
import { REGISTER_DEFS, recId, type MockRecord } from './registersData';
import { siteIndex } from './sites';

const B = API_BASE;
const isAdmin = () => viewer()?.key === 'pm';
const forbidden = () => problem(403, 'action_forbidden', 'You are not allowed to do this.');
const invalid = (path: string, code: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code }] });
const reasonOk = (b: { reason?: string }) => (b.reason ?? '').trim().length >= 3;
const bad = (path: string) => invalid(path, 'invalid');

type Row = PmoRegisterTemplate & { is_active: boolean };
const states = new WeakMap<Db, Row[]>();
const seed = (): Row[] => [
  {
    id: 'c38a0000-0000-4000-8000-000000000001', register_key: 'risks', name_en: 'Standard risk starter', name_ar: 'قالب مخاطر قياسي',
    record_type: null, pmo_types: [], is_default: true, is_system: true, version: 1,
    rows: [
      { risk_id: 'RISK-001', risk_statement: 'Late delivery of tower steel delays erection', category: 'Schedule', scope: 'Site', affected_sites: 3, probability: 3, impact: 4, response: 'Mitigate', mitigation_action: 'Order steel two weeks ahead of the erection window and confirm the delivery date weekly', risk_owner: 'Site manager', target_date: '2026-02-15', status: 'Open', trend: 'Stable', next_review_date: '2026-01-15' },
      { risk_id: 'RISK-002', risk_statement: 'Power connection delayed by the utility', category: 'External', scope: 'Program', probability: 2, impact: 5, response: 'Mitigate', mitigation_action: 'Submit the connection request with the site handover pack and track it weekly', risk_owner: 'Site manager', target_date: '2026-03-01', status: 'Open', trend: 'Stable', next_review_date: '2026-01-15' },
      { risk_id: 'RISK-003', risk_statement: 'Fiber cut during civil works', category: 'Technical', scope: 'Site', probability: 3, impact: 3, response: 'Avoid', mitigation_action: 'Mark all fiber routes on the civil drawings and brief the crew before digging', risk_owner: 'Civil lead', target_date: '2026-01-31', status: 'Open', trend: 'Stable', next_review_date: '2026-01-15' },
      { risk_id: 'RISK-004', risk_statement: 'Missing permits delay site access', category: 'Compliance', scope: 'Site', probability: 2, impact: 4, response: 'Transfer', mitigation_action: 'Start the permit application at site selection and assign a single owner', risk_owner: 'Site manager', target_date: '2026-02-01', status: 'Open', trend: 'Rising', next_review_date: '2026-01-15' },
    ],
    created_at: '2026-01-05T00:00:00.000Z', updated_at: '2026-01-05T00:00:00.000Z',
  },
  {
    id: 'c38a0000-0000-4000-8000-000000000002', register_key: 'lessons_learned', name_en: 'Standard lessons starter', name_ar: 'قالب دروس قياسي',
    record_type: null, pmo_types: [], is_default: true, is_system: true, version: 1,
    rows: [
      { lesson_date: '2026-01-05', title: 'Confirm steel delivery a week before erection', category: 'Schedule', source: 'Site erection delay', description: 'Tower steel arrived three days after the erection crew, so the crew waited on site.', lesson: 'Confirm the delivery date a week before the crew mobilises.', recommendation: 'Add a delivery confirmation call to the erection checklist.', applied_to: 'All new sites' },
      { lesson_date: '2026-01-05', title: 'Mark fiber routes before civil works', category: 'Safety', source: 'Fiber cut incident', description: 'A digger cut an unmarked fiber route during foundation works.', lesson: 'Mark every fiber route on the civil drawings before digging.', recommendation: 'Require a route-marking photo before any digging starts.', applied_to: 'Civil works' },
      { lesson_date: '2026-01-05', title: 'Submit the power request with the handover pack', category: 'Procurement', source: 'Power connection delay', description: 'The power connection request went in after handover, adding two weeks.', lesson: 'Submit the connection request together with the handover pack.', recommendation: 'Add the connection request to the handover checklist.', applied_to: 'All new sites' },
    ],
    created_at: '2026-01-05T00:00:00.000Z', updated_at: '2026-01-05T00:00:00.000Z',
  },
];
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = seed(); states.set(d, s); } return s; };
let seq = 0;
const dto = (r: Row): PmoRegisterTemplate => ({ id: r.id, register_key: r.register_key, name_en: r.name_en, name_ar: r.name_ar, record_type: r.record_type, pmo_types: r.pmo_types, is_default: r.is_default, is_system: r.is_system, rows: r.rows, version: r.version, created_at: r.created_at, updated_at: r.updated_at });
const defOf = (key: string) => REGISTER_DEFS.find((d) => d.register_key === key);
const rowsOk = (rows: unknown): rows is Record<string, unknown>[] => Array.isArray(rows) && rows.length >= 1 && rows.length <= 20 && rows.every((r) => typeof r === 'object' && r !== null && Object.keys(r).length >= 1 && Object.keys(r).length <= 200);
const ifMatch = (req: Request, version: number) => {
  const h = req.headers.get('If-Match');
  if (!h) return problem(428, 'precondition_required', 'If-Match is required');
  return Number(h.replace(/"/g, '')) === version ? null : problem(412, 'precondition_failed', 'The template changed; reload and retry');
};

type ContentItem = { id: string; kind: string; code: string; title_en: string; title_ar: string | null; category: string | null; body_en: string; body_ar: string | null; is_system: boolean; status: string; version: number };
type ContentState = { settings: ContentLibrarySettings; version: number; items: ContentItem[] };
const contentStates = new WeakMap<Db, ContentState>();
const contentState = (): ContentState => {
  const d = db(); let s = contentStates.get(d);
  if (!s) { s = { settings: { ...CONTENT_LIBRARY_SEED, kinds: [...CONTENT_LIBRARY_SEED.kinds] }, version: 0, items: [] }; contentStates.set(d, s); }
  return s;
};

export const pmoRegisterTemplateHandlers = [
  // Content library (0.15.9928): off by default; while off its record doors answer not found.
  http.get(`${B}/pmo-register-templates/content/settings`, () => {
    const g = guard(); if (g) return g;
    const s = contentState();
    return HttpResponse.json({ settings: s.settings, version: s.version, updated_at: null });
  }),
  http.put(`${B}/pmo-register-templates/content/settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const b = (await request.json()) as { settings?: Record<string, unknown>; reason?: string; version?: number | null };
    if (!b.settings || typeof b.settings.enabled !== 'boolean'
      || Object.keys(b.settings).some((k) => !['enabled', 'kinds', 'allow_custom', 'notify_admins'].includes(k))) return bad('/settings');
    if (!reasonOk(b)) return invalid('/reason', 'required');
    const s = contentState();
    if (b.version != null && b.version !== s.version) return problem(412, 'precondition_failed', 'The settings changed; reload and retry');
    s.settings = { ...CONTENT_LIBRARY_SEED, ...(b.settings as Partial<ContentLibrarySettings>) };
    s.version += 1;
    return HttpResponse.json({ settings: s.settings, version: s.version, updated_at: null });
  }),
  http.get(`${B}/pmo-register-templates/content`, ({ request }) => {
    const g = guard(); if (g) return g;
    const s = contentState();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    const url = new URL(request.url);
    const kind = url.searchParams.get('kind'), q = (url.searchParams.get('q') ?? '').toLowerCase();
    const items = s.items.filter((x) => x.status === 'active' && (!kind || x.kind === kind)
      && (!q || x.title_en.toLowerCase().includes(q) || (x.title_ar ?? '').includes(q) || x.code.includes(q)));
    return HttpResponse.json({ settings: s.settings, items });
  }),
  http.post(`${B}/pmo-register-templates/content`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const s = contentState();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    if (!isAdmin()) return forbidden();
    const b = (await request.json()) as { record?: Record<string, unknown>; reason?: string };
    const r = b.record ?? {};
    if (!r.kind || !r.code || !r.title_en || !r.body_en) return bad('/record');
    if (!reasonOk(b)) return invalid('/reason', 'required');
    const at = s.items.findIndex((x) => x.code === r.code);
    if (at < 0 && !s.settings.allow_custom) return invalid('/code', 'invalid');
    const version = at >= 0 ? s.items[at]!.version + 1 : 1;
    const item = {
      id: `99280000-0000-4000-8000-${String(s.items.length + 1).padStart(12, '0')}`,
      kind: String(r.kind), code: String(r.code), title_en: String(r.title_en),
      title_ar: (r.title_ar as string) ?? null, category: (r.category as string) ?? null,
      body_en: String(r.body_en), body_ar: (r.body_ar as string) ?? null,
      is_system: false, status: String(r.status ?? 'active'), version,
    };
    if (at >= 0) s.items[at] = { ...s.items[at]!, ...item, id: s.items[at]!.id }; else s.items.push(item);
    return HttpResponse.json({ id: item.id, version });
  }),
  http.get(`${B}/pmo-register-templates`, ({ request }) => {
    const g = guard(); if (g) return g;
    const key = new URL(request.url).searchParams.get('register_key') ?? '';
    if (!/^[a-z][a-z0-9_-]{0,80}$/.test(key)) return bad('/register_key');
    if (!defOf(key)) return problem(404, 'not_found', 'Register not found');
    const items = S().filter((r) => r.is_active && r.register_key === key)
      .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name_en.localeCompare(b.name_en))
      .map((r) => ({ ...dto(r), enabled_for_current_type: r.pmo_types.length === 0 || r.pmo_types.includes('controlling') }));
    const out: PmoRegisterTemplateList = { register_key: key, current_pmo_type: 'controlling', items };
    return HttpResponse.json(out);
  }),
  http.post(`${B}/pmo-register-templates`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const b = (await request.json()) as { register_key?: string; name_en?: string; name_ar?: string | null; record_type?: string | null; pmo_types?: string[]; rows?: unknown; reason?: string };
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    if (!defOf(b.register_key)) return problem(404, 'not_found', 'Register not found');
    const name = (b.name_en ?? '').trim();
    if (!name || name.length > 60) return bad('/name_en');
    if (!rowsOk(b.rows)) return bad('/rows');
    if (!reasonOk(b)) return invalid('/reason', 'required');
    const mine = S().filter((r) => r.is_active && r.register_key === b.register_key);
    if (mine.some((r) => r.name_en.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'A template with this name already exists');
    const now = new Date().toISOString();
    const r: Row = { id: `c38a0000-0000-4000-a000-${String(++seq).padStart(12, '0')}`, register_key: b.register_key, name_en: name, name_ar: b.name_ar ?? null, record_type: b.record_type ?? null, pmo_types: (b.pmo_types ?? []).filter((x) => ['supportive', 'controlling', 'directive', 'strategic'].includes(x)), is_default: false, is_system: false, rows: b.rows, version: 1, created_at: now, updated_at: now, is_active: true };
    S().push(r);
    return HttpResponse.json(dto(r), { status: 201, headers: { ETag: '"1"' } });
  }),
  http.patch(`${B}/pmo-register-templates/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const r = S().find((x) => x.id === String(params.id) && x.is_active);
    if (!r) return problem(404, 'not_found', 'Template not found');
    const m = ifMatch(request, r.version); if (m) return m;
    const b = (await request.json()) as { name_en?: string; name_ar?: string | null; record_type?: string | null; pmo_types?: string[]; rows?: unknown; reason?: string };
    if (b.name_en !== undefined && (!(b.name_en ?? '').trim() || (b.name_en ?? '').trim().length > 60)) return bad('/name_en');
    if (b.rows !== undefined && !rowsOk(b.rows)) return bad('/rows');
    if (!reasonOk(b)) return invalid('/reason', 'required');
    const name = (b.name_en ?? r.name_en).trim();
    if (S().some((x) => x.id !== r.id && x.is_active && x.register_key === r.register_key && x.name_en.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'A template with this name already exists');
    r.name_en = name; if (b.name_ar !== undefined) r.name_ar = b.name_ar; if (b.record_type !== undefined) r.record_type = b.record_type;
    if (b.pmo_types !== undefined) r.pmo_types = b.pmo_types.filter((x) => ['supportive', 'controlling', 'directive', 'strategic'].includes(x));
    if (b.rows !== undefined) r.rows = b.rows;
    r.version += 1; r.updated_at = new Date().toISOString();
    return HttpResponse.json(dto(r), { headers: { ETag: `"${r.version}"` } });
  }),
  http.post(`${B}/pmo-register-templates/:id/default`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const r = S().find((x) => x.id === String(params.id) && x.is_active);
    if (!r) return problem(404, 'not_found', 'Template not found');
    const b = (await request.json()) as { reason?: string };
    if (!reasonOk(b)) return invalid('/reason', 'required');
    for (const x of S()) if (x.register_key === r.register_key) x.is_default = x.id === r.id;
    r.version += 1; r.updated_at = new Date().toISOString();
    return HttpResponse.json(dto(r), { headers: { ETag: `"${r.version}"` } });
  }),
  http.post(`${B}/pmo-register-templates/:id/archive`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const r = S().find((x) => x.id === String(params.id) && x.is_active);
    if (!r) return problem(404, 'not_found', 'Template not found');
    const b = (await request.json()) as { reason?: string };
    if (!reasonOk(b)) return invalid('/reason', 'required');
    if (r.is_system) return problem(422, 'system_template', 'A shipped template cannot be hidden');
    if (r.is_default) return problem(422, 'default_template', 'Pick another default before hiding this template');
    r.is_active = false; r.version += 1; r.updated_at = new Date().toISOString();
    return HttpResponse.json(dto(r), { headers: { ETag: `"${r.version}"` } });
  }),
  http.post(`${B}/pmo-register-templates/:id/apply`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const tpl = S().find((x) => x.id === String(params.id) && x.is_active);
    if (!tpl) return problem(404, 'not_found', 'Template not found');
    const def = defOf(tpl.register_key);
    if (!def) return problem(404, 'not_found', 'Register not found');
    const b = (await request.json()) as { site_id?: string };
    const si = b.site_id ? siteIndex(b.site_id) : null;
    if (def.site_scoped && (si === null || si < 0)) return invalid('/site_id', b.site_id ? 'site_not_found' : 'site_required');
    if (tpl.pmo_types.length > 0 && !tpl.pmo_types.includes('controlling')) return problem(422, 'wrong_pmo_type', 'This template is not enabled for the current PMO type');
    const created: string[] = [];
    const rejected: { index: number; reason: string }[] = [];
    const R = () => db().reg;
    tpl.rows.forEach((row, i) => {
      const data = visibleData(def, row as Record<string, unknown>);
      if (tpl.register_key === 'risks' && typeof data.risk_id === 'string' && R().records.some((x) => x.register_key === 'risks' && x.state !== 'voided' && (x.data as Record<string, unknown>).risk_id === data.risk_id)) {
        rejected.push({ index: i, reason: 'A risk with this id already exists.' });
        return;
      }
      const now = new Date().toISOString();
      const id = recId(++R().seq);
      const rec: MockRecord = { id, entity_id: id, version_no: 1, register_key: tpl.register_key as MockRecord['register_key'], record_type: tpl.record_type, site_index: si, state: 'entry', current_level: 1, levels_required: 2, data, version: 1, return_count: 0, last_return_note: null, created_by: viewer()!.employee_id ?? '9999', created_at: now, updated_at: now, steps: [] };
      R().records.unshift(rec);
      created.push(id);
    });
    save();
    return HttpResponse.json({ template_id: tpl.id, register_key: tpl.register_key, created: created.length, rejected: rejected.length, created_ids: created, rejected_rows: rejected, bulk_action_id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}` }, { status: 201 });
  }),
];
