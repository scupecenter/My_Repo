// MSW handlers for QR labels (999685): the setting (off by default), ensure/rotate/revoke,
// batch print and resolve. The mock token grants nothing either: resolve answers only for
// a token this mock issued and still holds active.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { guard, problem } from './handlers';

const B = API_BASE;
const setting = {
  enabled: false,
  entities: ['site', 'warehouse_lot', 'warehouse_serial', 'tools_equipment', 'vehicle', 'as_built', 'deliverables'],
  label_size: 'medium', include_name: true, allow_offline_scan_cache: false,
  version: 0, updated_at: null as string | null, updated_by: null as { id: string; display_name: string } | null,
};
interface MockLabel { id: string; entity_type: string; entity_id: string; token: string; status: string; generation: number }
const labels = new Map<string, MockLabel>();
let seq = 0;
const token = () => Array.from({ length: 64 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
const view = (l: MockLabel, withToken: boolean) => ({
  id: l.id, entity_type: l.entity_type, entity_id: l.entity_id, code: 'QR-' + l.entity_id.slice(0, 8),
  name: setting.include_name ? 'Demo record' : null, name_ar: null, project_id: null,
  status: l.status, generation: l.generation, label_size: setting.label_size,
  include_name: setting.include_name, scan_path: withToken ? `/qr/${l.token}` : null,
  target_path: '/sites/' + l.entity_id,
});
const ensure = (entity_type: string, entity_id: string) => {
  const key = entity_type + ':' + entity_id;
  let l = labels.get(key);
  if (!l || l.status !== 'active') {
    l = { id: 'qr-' + (++seq), entity_type, entity_id, token: token(), status: 'active', generation: 1 };
    labels.set(key, l);
    return { ...view(l, true), created: true };
  }
  return { ...view(l, true), created: false };
};
const off = () => problem(403, 'action_forbidden', 'QR labels are switched off in Settings.');

export const qrHandlers = [
  http.get(`${B}/qr-labels`, () => {
    const g = guard(); if (g) return g;
    const v = { ...setting } as Record<string, unknown>;
    delete v.version; delete v.updated_at; delete v.updated_by;
    return HttpResponse.json(v);
  }),
  http.get(`${B}/settings/qr-labels`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(setting);
  }),
  http.put(`${B}/settings/qr-labels`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    Object.assign(setting, {
      enabled: b.enabled, entities: b.entities, label_size: b.label_size,
      include_name: b.include_name, allow_offline_scan_cache: b.allow_offline_scan_cache,
      version: setting.version + 1, updated_at: new Date().toISOString(),
    });
    return HttpResponse.json(setting);
  }),
  http.post(`${B}/qr-labels/ensure`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!setting.enabled) return off();
    const b = (await request.json()) as { entity_type: string; entity_id: string };
    return HttpResponse.json(ensure(b.entity_type, b.entity_id));
  }),
  http.post(`${B}/qr-labels/print-batch`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!setting.enabled) return off();
    const b = (await request.json()) as { items: { entity_type: string; entity_id: string }[]; format: string };
    return HttpResponse.json({
      format: b.format ?? 'sheet', label_size: setting.label_size, include_name: setting.include_name,
      items: b.items.map((i) => ensure(i.entity_type, i.entity_id)),
    });
  }),
  http.post(`${B}/qr-labels/resolve`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { token: string };
    const l = [...labels.values()].find((x) => x.token === b.token && x.status === 'active');
    if (!setting.enabled || !l) return problem(403, 'action_forbidden', 'This QR label cannot be opened.');
    return HttpResponse.json({ ...view(l, false), allow_offline_scan_cache: setting.allow_offline_scan_cache, scan_count: 1 });
  }),
  http.post(`${B}/qr-labels/:id/rotate`, ({ params }) => {
    const g = guard(); if (g) return g;
    const l = [...labels.values()].find((x) => x.id === params.id && x.status === 'active');
    if (!l) return problem(404, 'not_found', 'Record not found');
    l.token = token(); l.generation += 1;
    return HttpResponse.json(view(l, true));
  }),
  http.post(`${B}/qr-labels/:id/revoke`, ({ params }) => {
    const g = guard(); if (g) return g;
    const l = [...labels.values()].find((x) => x.id === params.id && x.status === 'active');
    if (!l) return problem(404, 'not_found', 'Record not found');
    l.status = 'revoked';
    return HttpResponse.json(view(l, false));
  }),
  http.get(`${B}/qr-labels/:id/scans`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: [] });
  }),
];
