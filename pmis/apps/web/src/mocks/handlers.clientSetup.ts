// MSW handlers for Client Setup (contract 0.15.10870, migration 10870): migration / import and the commercial
// checklist. Synthetic data only; both features start off, as on the server. State is kept in memory, so a test
// that enables a feature sees it enabled until the page is reloaded.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { viewer } from './db';
import { guard, problem } from './handlers';

const B = `${API_BASE}/settings/client-setup`;
const isAdmin = () => viewer()?.key === 'pm';
const needAdmin = () => guard() ?? (isAdmin() ? null : problem(403, 'action_forbidden', 'Administrators only'));
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
const now = () => new Date().toISOString();
const bad = (path: string, code: string, title = 'Validation failed') => problem(422, 'validation_failed', title, { errors: [{ path, code }] });
const noReason = (b: { reason?: string }) => ((b.reason ?? '').trim().length < 3 ? bad('/reason', 'required', 'A reason is required') : null);
const body = async <T,>(request: Request): Promise<T> => (await request.json().catch(() => ({}))) as T;
const stale = (request: Request, version: number) => {
  const h = request.headers.get('If-Match');
  if (!h) return problem(428, 'precondition_required', 'If-Match is required');
  return Number(h.replace(/"/g, '')) === version ? null : problem(412, 'precondition_failed', 'The setting changed; reload and retry');
};

// ---------------------------------------------------------------- migration / import
const importSettings = {
  enabled: false, allowed_entities: ['sites', 'users', 'companies', 'document_types'], max_rows: 5000, max_file_mb: 10,
  duplicate_policy: 'skip', allow_update_existing: false, require_reason: true, allow_undo: true,
  default_region_code: null as string | null, notify_on_complete: false, version: 1,
  updated_at: null as string | null, updated_by: null as { id: string; display_name: string } | null,
};
const importView = () => ({ ...importSettings, can_edit: isAdmin() });
const FIELDS: Record<string, { natural_key: string; fields: { code: string; required: boolean; type: string }[] }> = {
  sites: { natural_key: 'site_code', fields: [['site_code', 1, 'text'], ['name', 1, 'text'], ['name_ar', 0, 'text'], ['region_code', 0, 'text'], ['address', 0, 'text'], ['latitude', 0, 'number'], ['longitude', 0, 'number'], ['site_type', 0, 'text'], ['project_phase', 0, 'text'], ['is_active', 0, 'boolean']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
  users: { natural_key: 'email', fields: [['email', 1, 'text'], ['display_name', 1, 'text'], ['phone', 0, 'text'], ['locale', 0, 'text'], ['employee_id', 0, 'text']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
  companies: { natural_key: 'name', fields: [['name', 1, 'text'], ['type', 0, 'text'], ['company_type', 0, 'text'], ['contract_ref', 0, 'text'], ['contract_start', 0, 'date'], ['contract_end', 0, 'date'], ['is_active', 0, 'boolean']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
  document_types: { natural_key: 'code', fields: [['code', 1, 'text'], ['name_en', 1, 'text'], ['name_ar', 0, 'text'], ['kind', 0, 'text'], ['is_mandatory', 0, 'boolean'], ['has_expiry', 0, 'boolean'], ['is_active', 0, 'boolean']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
};
interface MockRow { row_no: number; source_key: string | null; action: string; status: string; errors: string[]; mapped: Record<string, unknown>; target_id: string | null }
interface MockRun {
  id: string; entity: string; source_name: string; file_name: string; format: string; status: string;
  mapping: Record<string, string>; counts: { total: number; create: number; update: number; skip: number; error: number };
  rows: MockRow[]; row_total: number; version: number; created_at: string; created_by: null;
}
const runs: MockRun[] = [];
let runSeq = 0;
const runSummary = (r: MockRun) => ({ ...r, rows: undefined });

function parseRows(format: string, text: string): Record<string, string>[] {
  if (format === 'json') {
    const parsed: unknown = JSON.parse(text || '[]');
    const list = Array.isArray(parsed) ? parsed : ((parsed as { rows?: unknown[] }).rows ?? []);
    return list.map((x) => Object.fromEntries(Object.entries(x as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])));
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const split = (l: string) => l.split(format === 'tsv' ? '\t' : ',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const head = split(lines[0]);
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i] ?? `col_${i}`, v])));
}

// ---------------------------------------------------------------- commercial checklist
const checklistSettings = {
  enabled: false, require_owner: false, require_evidence: false, notify_overdue: false, overdue_grace_days: 0,
  allow_custom_steps: true, version: 1, updated_at: null as string | null,
  updated_by: null as { id: string; display_name: string } | null,
};
const checklistView = () => ({ ...checklistSettings, can_edit: isAdmin() });
const DEFAULT_STEPS: [string, string, string][] = [
  ['installation', 'Installation', 'التركيب'], ['branding', 'Branding', 'الهوية البصرية'], ['trial', 'Trial', 'الفترة التجريبية'],
  ['users', 'Users', 'المستخدمون'], ['permissions', 'Permissions', 'الصلاحيات'], ['data_import', 'Data import', 'استيراد البيانات'],
  ['documents', 'Documents', 'المستندات'], ['training', 'Training', 'التدريب'], ['go_live', 'Go-live', 'بدء التشغيل'],
];
interface MockItem {
  id: string; step_key: string; title_en: string; title_ar: string; description_en: string | null; description_ar: string | null;
  sort_order: number; status: string; owner_id: string | null; owner_name: string | null; due_date: string | null;
  completed_at: string | null; completed_by: null; evidence_link: string | null; notes: string | null;
  verify: { state: string; detail: string | null }; version: number; updated_at: string;
}
let itemSeq = 0;
const seedItem = ([step_key, title_en, title_ar]: [string, string, string], sort_order: number): MockItem => ({
  id: `00000000-0000-4000-8000-${String(++itemSeq).padStart(12, '0')}`, step_key, title_en, title_ar,
  description_en: null, description_ar: null, sort_order, status: 'pending', owner_id: null, owner_name: null,
  due_date: null, completed_at: null, completed_by: null, evidence_link: null, notes: null,
  verify: { state: step_key === 'training' || step_key === 'go_live' ? 'manual' : 'not_verified', detail: null },
  version: 1, updated_at: now(),
});
const items: MockItem[] = DEFAULT_STEPS.map((s, i) => seedItem(s, (i + 1) * 10));
const checklistBody = () => {
  const total = items.length;
  const done = items.filter((i) => i.status === 'done' || i.status === 'not_applicable').length;
  return {
    items: [...items].sort((a, b) => a.sort_order - b.sort_order),
    summary: {
      total, done, blocked: items.filter((i) => i.status === 'blocked').length,
      overdue: items.filter((i) => i.due_date && i.due_date < now().slice(0, 10) && i.status !== 'done' && i.status !== 'not_applicable').length,
      percent: total ? Math.round((done / total) * 100) : 0,
    },
  };
};

export const clientSetupHandlers = [
  // ---- migration / import settings and catalogue
  http.get(`${B}/migration-import`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(importView(), tag(importSettings.version)); }),
  http.put(`${B}/migration-import`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = stale(request, importSettings.version); if (p) return p;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    Object.assign(importSettings, {
      enabled: !!b.enabled, allowed_entities: b.allowed_entities ?? importSettings.allowed_entities,
      max_rows: Number(b.max_rows ?? importSettings.max_rows), max_file_mb: Number(b.max_file_mb ?? importSettings.max_file_mb),
      duplicate_policy: b.duplicate_policy ?? importSettings.duplicate_policy,
      allow_update_existing: !!b.allow_update_existing, require_reason: !!b.require_reason, allow_undo: !!b.allow_undo,
      default_region_code: (b.default_region_code as string | null) ?? null, notify_on_complete: !!b.notify_on_complete,
      version: importSettings.version + 1, updated_at: now(),
    });
    return HttpResponse.json(importView(), tag(importSettings.version));
  }),
  http.get(`${B}/migration-import/entities`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: Object.entries(FIELDS).map(([entity, d]) => ({ entity, ...d })) });
  }),
  // ---- import runs: preview, list, read, apply, undo, report
  http.post(`${B}/migration-import/runs`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ entity: string; source_name: string; file_name: string; format: string; content_text?: string; mapping: Record<string, string>; reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    if (!importSettings.enabled) return problem(422, 'feature_disabled', 'Migration / import is off');
    if (!importSettings.allowed_entities.includes(b.entity)) return problem(403, 'action_forbidden', 'This data type is not allowed');
    const def = FIELDS[b.entity];
    if (!def) return bad('/entity', 'invalid');
    const source = b.format === 'xlsx' ? [] : parseRows(b.format, b.content_text ?? '');
    const rows: MockRow[] = source.map((src, i) => {
      const mapped = Object.fromEntries(Object.entries(b.mapping ?? {}).map(([target, col]) => [target, src[col] ?? '']));
      const errors = def.fields.filter((f) => f.required && !String(mapped[f.code] ?? '').trim()).map((f) => `${f.code} is required`);
      return {
        row_no: i + 1, source_key: String(mapped[def.natural_key] ?? '') || null,
        action: errors.length ? 'error' : 'create', status: errors.length ? 'error' : 'pending',
        errors, mapped, target_id: null,
      };
    });
    const counts = { total: rows.length, create: rows.filter((x) => x.action === 'create').length, update: 0, skip: 0, error: rows.filter((x) => x.action === 'error').length };
    const run: MockRun = {
      id: `00000000-0000-4000-8000-${String(++runSeq).padStart(12, '0')}`, entity: b.entity, source_name: b.source_name,
      file_name: b.file_name, format: b.format, status: 'previewed', mapping: b.mapping ?? {}, counts, rows,
      row_total: rows.length, version: 1, created_at: now(), created_by: null,
    };
    runs.unshift(run);
    return HttpResponse.json(run, { status: 201, ...tag(run.version) });
  }),
  http.get(`${B}/migration-import/runs`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const limit = Number(q.get('limit') ?? 20), offset = Number(q.get('offset') ?? 0);
    return HttpResponse.json({ items: runs.slice(offset, offset + limit).map(runSummary), total: runs.length });
  }),
  http.get(`${B}/migration-import/runs/:id/report.csv`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const csv = ['row_no,source_key,action,status,errors,target_id',
      ...run.rows.map((r) => [r.row_no, r.source_key ?? '', r.action, r.status, r.errors.join('; '), r.target_id ?? ''].join(','))].join('\n');
    return new HttpResponse(csv, { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="import-report-${run.id}.csv"` } });
  }),
  http.get(`${B}/migration-import/runs/:id`, ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const q = new URL(request.url).searchParams;
    const status = q.get('row_status');
    const rows = run.rows.filter((r) => !status || r.status === status)
      .slice(Number(q.get('rows_offset') ?? 0), Number(q.get('rows_offset') ?? 0) + Number(q.get('rows_limit') ?? 200));
    return HttpResponse.json({ ...run, rows }, tag(run.version));
  }),
  http.post(`${B}/migration-import/runs/:id/apply`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const p = stale(request, run.version); if (p) return p;
    const r = noReason(await body<{ reason?: string }>(request)); if (r) return r;
    if (run.status !== 'previewed') return problem(409, 'invalid_transition', 'Only a previewed run can be applied');
    run.rows.forEach((row) => { if (row.status === 'pending') { row.status = 'applied'; row.target_id = `mock-${run.id.slice(-4)}-${row.row_no}`; } });
    run.status = 'applied'; run.version += 1;
    return HttpResponse.json(run, tag(run.version));
  }),
  http.post(`${B}/migration-import/runs/:id/undo`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const r = noReason(await body<{ reason?: string }>(request)); if (r) return r;
    if (!importSettings.allow_undo) return problem(422, 'feature_disabled', 'Undo is off');
    if (run.status !== 'applied') return problem(409, 'invalid_transition', 'Only an applied run can be undone');
    run.rows.forEach((row) => { if (row.status === 'applied') row.status = 'undone'; });
    run.status = 'undone'; run.version += 1;
    return HttpResponse.json(run, tag(run.version));
  }),
  // ---- commercial checklist settings and steps
  http.get(`${B}/commercial-checklist`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(checklistView(), tag(checklistSettings.version)); }),
  http.put(`${B}/commercial-checklist`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = stale(request, checklistSettings.version); if (p) return p;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    Object.assign(checklistSettings, {
      enabled: !!b.enabled, require_owner: !!b.require_owner, require_evidence: !!b.require_evidence,
      notify_overdue: !!b.notify_overdue, overdue_grace_days: Number(b.overdue_grace_days ?? 0),
      allow_custom_steps: !!b.allow_custom_steps, version: checklistSettings.version + 1, updated_at: now(),
    });
    return HttpResponse.json(checklistView(), tag(checklistSettings.version));
  }),
  http.get(`${B}/commercial-checklist/items`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(checklistBody()); }),
  http.post(`${B}/commercial-checklist/items`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ step_key: string; title_en: string; title_ar: string; description_en?: string | null; description_ar?: string | null; sort_order?: number; reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    if (!checklistSettings.allow_custom_steps) return problem(422, 'feature_disabled', 'Custom steps are off');
    if (items.some((i) => i.step_key === b.step_key)) return bad('/step_key', 'duplicate', 'A step with this code already exists');
    const item = seedItem([b.step_key, b.title_en, b.title_ar], b.sort_order ?? (items.length + 1) * 10);
    item.description_en = b.description_en ?? null; item.description_ar = b.description_ar ?? null;
    item.verify = { state: 'manual', detail: null };
    items.push(item);
    return HttpResponse.json(item, { status: 201 });
  }),
  http.patch(`${B}/commercial-checklist/items/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const item = items.find((i) => i.id === params.id);
    if (!item) return problem(404, 'not_found', 'Step not found');
    const b = await body<{ status?: string; owner_id?: string | null; due_date?: string | null; evidence_link?: string | null; notes?: string | null; reason?: string; version?: number }>(request);
    const r = noReason(b); if (r) return r;
    if (b.version !== undefined && b.version !== item.version) return problem(412, 'precondition_failed', 'The step changed; reload and retry');
    if (b.status === 'done' && checklistSettings.require_evidence && !(b.evidence_link ?? item.evidence_link)) return bad('/evidence_link', 'required', 'Evidence is required');
    if (checklistSettings.require_owner && !(b.owner_id ?? item.owner_id)) return bad('/owner_id', 'required', 'An owner is required');
    Object.assign(item, {
      status: b.status ?? item.status, owner_id: b.owner_id === undefined ? item.owner_id : b.owner_id,
      due_date: b.due_date === undefined ? item.due_date : b.due_date,
      evidence_link: b.evidence_link === undefined ? item.evidence_link : b.evidence_link,
      notes: b.notes === undefined ? item.notes : b.notes, version: item.version + 1, updated_at: now(),
      completed_at: b.status === 'done' ? now() : b.status ? null : item.completed_at,
    });
    return HttpResponse.json(item);
  }),
  http.post(`${B}/commercial-checklist/reset`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const r = noReason(await body<{ reason?: string }>(request)); if (r) return r;
    DEFAULT_STEPS.forEach((s, i) => { if (!items.some((x) => x.step_key === s[0])) items.push(seedItem(s, (i + 1) * 10)); });
    return HttpResponse.json(checklistBody());
  }),
];
