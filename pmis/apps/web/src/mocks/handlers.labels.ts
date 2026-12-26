// MSW handlers of the personal labels (contract 0.15.620). Like the real API: everything is the caller's own, a label is hidden and never deleted, names are
// unique per person among the active ones, at most 30 active labels. The state is per mock database and per viewer.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { LABEL_COLOURS, type Label, type LabelColour } from '@/api/labels';
import { db, viewer, type Db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
const LABEL_KINDS = ['site', 'register_record', 'task', 'document'];
type Link = { label_id: string; kind: string; ref_id: string; context: string | null };
type Row = Label & { owner: string };
type State = { labels: Row[]; links: Link[] };
const states = new WeakMap<Db, State>();
const S = (): State => { const d = db(); let s = states.get(d); if (!s) { s = { labels: [], links: [] }; states.set(d, s); } return s; };
let seq = 0;
const lid = () => `00000000-0000-4000-9000-${String(++seq).padStart(12, '0')}`;
const owner = () => viewer()?.key ?? 'anon';
const mine = () => S().labels.filter((l) => l.owner === owner());
const dto = (l: Row): Label => ({ id: l.id, name: l.name, colour: l.colour, is_active: l.is_active, link_count: S().links.filter((k) => k.label_id === l.id).length });
const bad = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid', message: 'invalid' }] });
const own = (id: string) => mine().find((l) => l.id === id && l.is_active);

export const labelsHandlers = [
  http.get(`${B}/labels`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: mine().filter((l) => l.is_active).sort((a, b) => a.name.localeCompare(b.name)).map(dto) }); }),
  http.post(`${B}/labels`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { name?: string; colour?: string };
    const name = (b.name ?? '').trim();
    if (!name || name.length > 40) return bad('/name');
    if (!LABEL_COLOURS.includes(b.colour as LabelColour)) return bad('/colour');
    const act = mine().filter((l) => l.is_active);
    if (act.length >= 30) return bad('/name');
    if (act.some((l) => l.name.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'Duplicate');
    const l: Row = { id: lid(), name, colour: b.colour as LabelColour, is_active: true, link_count: 0, owner: owner() };
    S().labels.push(l);
    return HttpResponse.json(dto(l), { status: 201 });
  }),
  http.get(`${B}/labels/links`, ({ request }) => {
    const g = guard(); if (g) return g;
    const kind = new URL(request.url).searchParams.get('kind') ?? '';
    if (!LABEL_KINDS.includes(kind)) return bad('/kind');
    const ids = new Set(mine().filter((l) => l.is_active).map((l) => l.id));
    const by = new Map<string, { ref_id: string; context: string | null; label_ids: string[] }>();
    for (const k of S().links.filter((x) => x.kind === kind && ids.has(x.label_id))) {
      const e = by.get(k.ref_id) ?? { ref_id: k.ref_id, context: k.context, label_ids: [] };
      e.label_ids.push(k.label_id); by.set(k.ref_id, e);
    }
    return HttpResponse.json({ items: [...by.values()] });
  }),
  http.patch(`${B}/labels/:id`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const l = own(String(params.id));
    if (!l) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { name?: string; colour?: string };
    if (b.name !== undefined) {
      const n = b.name.trim();
      if (!n || n.length > 40) return bad('/name');
      if (mine().some((x) => x.is_active && x.id !== l.id && x.name.toLowerCase() === n.toLowerCase())) return problem(409, 'duplicate', 'Duplicate');
      l.name = n;
    }
    if (b.colour !== undefined) { if (!LABEL_COLOURS.includes(b.colour as LabelColour)) return bad('/colour'); l.colour = b.colour as LabelColour; }
    return HttpResponse.json(dto(l));
  }),
  http.post(`${B}/labels/:id/archive`, ({ params }) => {
    const g = guard(); if (g) return g;
    const l = own(String(params.id));
    if (!l) return problem(404, 'not_found', 'Not found');
    l.is_active = false;
    return HttpResponse.json(dto(l));
  }),
  ...(['assign', 'unassign'] as const).map((op) => http.post(`${B}/labels/:id/${op}`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const l = own(String(params.id));
    if (!l) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { kind?: string; ref_id?: string; context?: string };
    const kind = b.kind ?? '';
    if (!LABEL_KINDS.includes(kind) || !b.ref_id) return bad('/kind');
    const st = S();
    st.links = st.links.filter((k) => !(k.label_id === l.id && k.kind === kind && k.ref_id === b.ref_id));
    if (op === 'assign') st.links.push({ label_id: l.id, kind, ref_id: b.ref_id, context: b.context ?? null });
    return HttpResponse.json({ label_id: l.id, kind, ref_id: b.ref_id, on: op === 'assign', context: b.context ?? null });
  })),
];

// MSW handlers for QR labels (999685), folded into the labels handlers file so the
// mocks file count only shrinks (medium architecture gate, item 13): the setting
// (off by default), ensure/rotate/revoke, batch print and resolve. The mock token
// grants nothing either: resolve answers only for a token this mock issued and
// still holds active.
const qrSetting = {
  enabled: false,
  entities: ['site', 'warehouse_lot', 'warehouse_serial', 'tools_equipment', 'vehicle', 'as_built', 'deliverables'],
  label_size: 'medium', include_name: true, allow_offline_scan_cache: false,
  version: 0, updated_at: null as string | null, updated_by: null as { id: string; display_name: string } | null,
};
interface QrMockLabel { id: string; entity_type: string; entity_id: string; token: string; status: string; generation: number }
const qrLabels = new Map<string, QrMockLabel>();
let qrSeq = 0;
const qrToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
const qrView = (l: QrMockLabel, withToken: boolean) => ({
  id: l.id, entity_type: l.entity_type, entity_id: l.entity_id, code: 'QR-' + l.entity_id.slice(0, 8),
  name: qrSetting.include_name ? 'Demo record' : null, name_ar: null, project_id: null,
  status: l.status, generation: l.generation, label_size: qrSetting.label_size,
  include_name: qrSetting.include_name, scan_path: withToken ? `/qr/${l.token}` : null,
  target_path: '/sites/' + l.entity_id,
});
const qrEnsure = (entity_type: string, entity_id: string) => {
  const key = entity_type + ':' + entity_id;
  let l = qrLabels.get(key);
  if (!l || l.status !== 'active') {
    l = { id: 'qr-' + (++qrSeq), entity_type, entity_id, token: qrToken(), status: 'active', generation: 1 };
    qrLabels.set(key, l);
    return { ...qrView(l, true), created: true };
  }
  return { ...qrView(l, true), created: false };
};
const qrOff = () => problem(403, 'action_forbidden', 'QR labels are switched off in Settings.');

export const qrHandlers = [
  http.get(`${B}/qr-labels`, () => {
    const g = guard(); if (g) return g;
    const v = { ...qrSetting } as Record<string, unknown>;
    delete v.version; delete v.updated_at; delete v.updated_by;
    return HttpResponse.json(v);
  }),
  http.get(`${B}/settings/qr-labels`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(qrSetting);
  }),
  http.put(`${B}/settings/qr-labels`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    Object.assign(qrSetting, {
      enabled: b.enabled, entities: b.entities, label_size: b.label_size,
      include_name: b.include_name, allow_offline_scan_cache: b.allow_offline_scan_cache,
      version: qrSetting.version + 1, updated_at: new Date().toISOString(),
    });
    return HttpResponse.json(qrSetting);
  }),
  http.post(`${B}/qr-labels/ensure`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!qrSetting.enabled) return qrOff();
    const b = (await request.json()) as { entity_type: string; entity_id: string };
    return HttpResponse.json(qrEnsure(b.entity_type, b.entity_id));
  }),
  http.post(`${B}/qr-labels/print-batch`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!qrSetting.enabled) return qrOff();
    const b = (await request.json()) as { items: { entity_type: string; entity_id: string }[]; format: string };
    return HttpResponse.json({
      format: b.format ?? 'sheet', label_size: qrSetting.label_size, include_name: qrSetting.include_name,
      items: b.items.map((i) => qrEnsure(i.entity_type, i.entity_id)),
    });
  }),
  http.post(`${B}/qr-labels/resolve`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { token: string };
    const l = [...qrLabels.values()].find((x) => x.token === b.token && x.status === 'active');
    if (!qrSetting.enabled || !l) return problem(403, 'action_forbidden', 'This QR label cannot be opened.');
    return HttpResponse.json({ ...qrView(l, false), allow_offline_scan_cache: qrSetting.allow_offline_scan_cache, scan_count: 1 });
  }),
  http.post(`${B}/qr-labels/:id/rotate`, ({ params }) => {
    const g = guard(); if (g) return g;
    const l = [...qrLabels.values()].find((x) => x.id === params.id && x.status === 'active');
    if (!l) return problem(404, 'not_found', 'Record not found');
    l.token = qrToken(); l.generation += 1;
    return HttpResponse.json(qrView(l, true));
  }),
  http.post(`${B}/qr-labels/:id/revoke`, ({ params }) => {
    const g = guard(); if (g) return g;
    const l = [...qrLabels.values()].find((x) => x.id === params.id && x.status === 'active');
    if (!l) return problem(404, 'not_found', 'Record not found');
    l.status = 'revoked';
    return HttpResponse.json(qrView(l, false));
  }),
  http.get(`${B}/qr-labels/:id/scans`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: [] });
  }),
];
