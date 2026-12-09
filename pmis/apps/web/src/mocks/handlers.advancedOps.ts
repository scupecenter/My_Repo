import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';

/** GAP2-06..09 (migration 9120): advanced operations switches, all off by default. */
let config = {
  approval_quorum: { enabled: false, require_reason: true },
  vendor_sla: { enabled: false, auto_deductions: false, external_notify: false, scorecard_period: 'monthly' },
  document_review: { enabled: false, min_reviewers: 2, external_notify: false },
  incident_investigation: { enabled: false, require_capa_verification: true, external_notify: false },
};
let version = 1;
const body = () => ({ config, version, can_edit: true, updated_at: null });

/** GAP2-09 (migration 8930): one investigation per incident record, in memory for the mock phase. */
type Capa = {
  id: string; investigation_id: string; kind: string; action_en: string; action_ar: string | null;
  owner_id: string | null; due_date: string | null; status: string; effectiveness_check: string | null;
  verified_by: string | null; verified_at: string | null; created_at: string; owner_name: string | null;
};
type Inv = {
  id: string; incident_entity_id: string; site_id: string | null; region_id: number | null;
  method: string; status: string; lead_id: string | null; root_cause_category: string | null;
  root_cause: string | null; contributing_factors: unknown[]; timeline: unknown[]; due_date: string | null;
  closed_at: string | null; closed_by: string | null; closure_verified_by: string | null;
  created_at: string; updated_at: string; lead_name: string | null;
};
const investigations = new Map<string, Inv>();
const capas = new Map<string, Capa[]>();
let seq = 0;
const nid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const now = () => new Date().toISOString();
let stampSeq = 0;
const stamps: Record<string, unknown>[] = [];

export const advancedOpsHandlers = [
  http.post(`${B}/document-review/compare`, async ({ request }) => {
    const b = (await request.json()) as { file_id: string; compare_file_id: string };
    return HttpResponse.json({
      id: 'review-1', file_id: b.file_id, compare_file_id: b.compare_file_id, same_slot: true,
      metadata_diff: {
        version: { from: 2, to: 1 }, original_name: { from: 'plan-v2.pdf', to: 'plan-v1.pdf' },
        size_bytes: { from: 2000, to: 1000 }, sha256_changed: true,
        mime_type: { from: 'application/pdf', to: 'application/pdf' },
      },
      redlines: [{ type: 'added', text: 'concrete' }, { type: 'removed', text: 'steel' }],
      added_words: 1, removed_words: 1, text_available: true,
      created_by: 'user-pm', created_at: '2026-12-07T10:00:00Z',
    });
  }),
  http.post(`${B}/document-review/stamps`, async ({ request }) => {
    const b = (await request.json()) as { file_id: string; stamp_type: string; note?: string; round?: number };
    if (b.stamp_type === 'approved' && b.file_id === 'own-file') {
      return HttpResponse.json({ type: 'about:blank', status: 422, code: 'validation_failed', title: 'A value is not allowed.' }, { status: 422 });
    }
    stampSeq += 1;
    const stamp = {
      id: `stamp-${stampSeq}`, file_id: b.file_id, review_id: null, reviewer_id: 'user-pm',
      stamp_type: b.stamp_type, note: b.note ?? null, position: {}, round: b.round ?? 1,
      created_at: '2026-12-07T10:00:00Z',
    };
    stamps.push(stamp);
    const items = stamps.filter((x) => x.file_id === b.file_id);
    return HttpResponse.json({
      stamp,
      summary: {
        file_id: b.file_id, min_reviewers: 2,
        approved_reviewers: items.filter((x) => x.stamp_type === 'approved').length,
        rejected_reviewers: items.filter((x) => x.stamp_type === 'rejected').length,
        state: items.some((x) => x.stamp_type === 'rejected') ? 'rejected' : 'pending', items,
      },
      min_reviewers: 2,
    });
  }),
  http.get(`${B}/document-review/files/:fileId/stamps`, ({ params }) => {
    const items = stamps.filter((x) => x.file_id === params.fileId);
    return HttpResponse.json({
      file_id: params.fileId, min_reviewers: 2,
      approved_reviewers: items.filter((x) => x.stamp_type === 'approved').length,
      rejected_reviewers: items.filter((x) => x.stamp_type === 'rejected').length,
      state: items.some((x) => x.stamp_type === 'rejected') ? 'rejected' : 'pending', items,
    });
  }),
  http.get(`${B}/settings/advanced-ops`, () => HttpResponse.json(body())),
  http.put(`${B}/settings/advanced-ops`, async ({ request }) => {
    const b = (await request.json()) as { config: typeof config };
    config = b.config;
    version += 1;
    return HttpResponse.json(body());
  }),
  http.get(`${B}/incident-investigations/indicators`, () => {
    const all = [...investigations.values()];
    const allCapa = [...capas.values()].flat();
    return HttpResponse.json({
      from: null, to: null, incidents: 0, by_severity: {},
      investigations_open: all.filter((i) => i.status !== 'closed').length,
      investigations_overdue: all.filter((i) => i.status !== 'closed' && i.due_date && i.due_date < now().slice(0, 10)).length,
      investigations_closed: all.filter((i) => i.status === 'closed').length,
      capa_open: allCapa.filter((c) => c.status === 'open' || c.status === 'in_progress').length,
      capa_overdue: 0,
      capa_verified: allCapa.filter((c) => c.status === 'verified').length,
      avg_days_to_close: null, repeat_root_causes: [],
    });
  }),
  http.get(`${B}/incident-investigations/:incident_entity_id`, ({ params }) => {
    const inv = investigations.get(params.incident_entity_id as string) ?? null;
    if (!inv) return HttpResponse.json({ investigation: null, capa: [] });
    return HttpResponse.json({ investigation: inv, capa: capas.get(inv.incident_entity_id) ?? [] });
  }),
  http.post(`${B}/incident-investigations`, async ({ request }) => {
    if (!config.incident_investigation.enabled) {
      return HttpResponse.json({ type: 'about:blank', title: 'check_violation', detail: 'advanced_ops area incident_investigation is off', status: 422 }, { status: 422 });
    }
    const b = (await request.json()) as Partial<Inv> & { incident_entity_id: string };
    const existing = investigations.get(b.incident_entity_id);
    const inv: Inv = {
      id: existing?.id ?? nid(), incident_entity_id: b.incident_entity_id,
      site_id: existing?.site_id ?? null, region_id: existing?.region_id ?? null,
      method: b.method ?? existing?.method ?? 'five_whys',
      status: existing?.status === 'closed' ? 'closed' : (b.status ?? existing?.status ?? 'investigating'),
      lead_id: b.lead_id !== undefined ? b.lead_id : (existing?.lead_id ?? null),
      root_cause_category: b.root_cause_category !== undefined ? b.root_cause_category : (existing?.root_cause_category ?? null),
      root_cause: b.root_cause !== undefined ? b.root_cause : (existing?.root_cause ?? null),
      contributing_factors: b.contributing_factors ?? existing?.contributing_factors ?? [],
      timeline: b.timeline ?? existing?.timeline ?? [],
      due_date: b.due_date !== undefined ? b.due_date : (existing?.due_date ?? null),
      closed_at: existing?.closed_at ?? null, closed_by: existing?.closed_by ?? null,
      closure_verified_by: existing?.closure_verified_by ?? null,
      created_at: existing?.created_at ?? now(), updated_at: now(),
      lead_name: existing?.lead_name ?? null,
    };
    investigations.set(inv.incident_entity_id, inv);
    return HttpResponse.json(inv);
  }),
  http.post(`${B}/incident-investigations/capa`, async ({ request }) => {
    if (!config.incident_investigation.enabled) {
      return HttpResponse.json({ type: 'about:blank', title: 'check_violation', detail: 'advanced_ops area incident_investigation is off', status: 422 }, { status: 422 });
    }
    const b = (await request.json()) as Partial<Capa> & { investigation_id: string; action_en: string };
    const inv = [...investigations.values()].find((i) => i.id === b.investigation_id);
    if (!inv) return HttpResponse.json({ type: 'about:blank', title: 'no_data_found', detail: 'investigation not found', status: 422 }, { status: 422 });
    if (inv.status === 'closed') return HttpResponse.json({ type: 'about:blank', title: 'check_violation', detail: 'investigation is closed', status: 422 }, { status: 422 });
    const list = capas.get(inv.incident_entity_id) ?? [];
    const ix = b.id ? list.findIndex((c) => c.id === b.id) : -1;
    const row: Capa = {
      id: b.id ?? nid(), investigation_id: b.investigation_id,
      kind: b.kind ?? 'corrective', action_en: b.action_en, action_ar: b.action_ar ?? null,
      owner_id: b.owner_id ?? null, due_date: b.due_date ?? null,
      status: b.status ?? (ix >= 0 ? list[ix].status : 'open'),
      effectiveness_check: b.effectiveness_check ?? null,
      verified_by: b.status === 'verified' ? 'mock-user' : null,
      verified_at: b.status === 'verified' ? now() : null,
      created_at: ix >= 0 ? list[ix].created_at : now(),
      owner_name: ix >= 0 ? list[ix].owner_name : null,
    };
    if (ix >= 0) list[ix] = row; else list.push(row);
    capas.set(inv.incident_entity_id, list);
    if (inv.status === 'open' || inv.status === 'investigating') {
      inv.status = 'capa_pending';
      investigations.set(inv.incident_entity_id, inv);
    }
    return HttpResponse.json(row);
  }),
  http.post(`${B}/incident-investigations/close`, async ({ request }) => {
    const b = (await request.json()) as { investigation_id: string };
    const inv = [...investigations.values()].find((i) => i.id === b.investigation_id);
    if (!inv) return HttpResponse.json({ type: 'about:blank', title: 'no_data_found', detail: 'investigation not found', status: 422 }, { status: 422 });
    const list = capas.get(inv.incident_entity_id) ?? [];
    if ((inv.root_cause ?? '').trim().length < 3) {
      return HttpResponse.json({ type: 'about:blank', title: 'check_violation', detail: 'root cause is required before closure', status: 422 }, { status: 422 });
    }
    const openN = list.filter((c) => c.status === 'open' || c.status === 'in_progress').length;
    const doneN = list.filter((c) => c.status === 'done').length;
    const totalN = list.filter((c) => c.status !== 'cancelled').length;
    const requireVer = config.incident_investigation.require_capa_verification !== false;
    if (openN > 0 || (requireVer && (doneN > 0 || totalN === 0))) {
      return HttpResponse.json({ type: 'about:blank', title: 'check_violation', detail: 'CAPA actions are not finished and verified', status: 422 }, { status: 422 });
    }
    inv.status = 'closed';
    inv.closed_at = now();
    investigations.set(inv.incident_entity_id, inv);
    return HttpResponse.json(inv);
  }),
];
