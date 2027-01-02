// MSW handlers of the Report Center (contract 0.15.598): the library and a run. The mock registers have no report data of their own, so a run answers the
// shape the real API gives over a small fixed sample (the grouping, totals and chart are computed the same way the server does).
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { ReportDesign, ReportDesignInput, ReportsCompanyContacts, ReportSendContactsInput, ReportsSettings, ReportSchedule, ReportScheduleInput, ReportDeliveries, ReportLibrary, ReportRun, ReportSendInput } from '@/api/reports';
import { guard, problem } from './handlers';

const B = API_BASE;
const ITEMS: ReportLibrary['items'] = [
  { key: 'procurement_status', group: 'procurement', title_en: 'Procurement status', title_ar: 'حالة المشتريات', group_by: 'state', default_view: 'grouped' },
  { key: 'issues_overview', group: 'quality', title_en: 'Issues overview', title_ar: 'نظرة عامة على المشاكل', group_by: 'state', default_view: 'chart' },
  { key: 'equipment_status', group: 'equipment', title_en: 'Tools and equipment', title_ar: 'الأدوات والمعدات', group_by: 'state', default_view: 'grouped' },
  { key: 'src_site_master', group: 'sources', title_en: 'Site master (source)', title_ar: 'سجل المواقع (مصدر)', group_by: 'state', default_view: 'table' },
];
const GROUPS: ReportLibrary['groups'] = [
  { key: 'procurement', label_en: 'Procurement', label_ar: 'المشتريات' },
  { key: 'quality', label_en: 'Quality and issues', label_ar: 'الجودة والمشاكل' },
  { key: 'equipment', label_en: 'Tools and equipment', label_ar: 'الأدوات والمعدات' },
  { key: 'sources', label_en: 'Data sources', label_ar: 'مصادر البيانات' },
];
const DELIVERIES: ReportDeliveries['items'] = [];
let SCHEDULES: ReportSchedule[] = [];
let DESIGNS: ReportDesign[] = [];
const CFG = { logo: false, header_en: '', header_ar: '', formats: {} as Record<string, ('csv' | 'pdf' | 'email')[]>, row_limit: 5000, hidden: [] as string[], retention_days: 365, version: 1, updated_at: null as string | null };
const cfgBody = (): ReportsSettings => ({ ...CFG, roles: [{ code: 'PM', name_en: 'Project Manager', name_ar: 'مدير المشروع' }, { code: 'CW', name_en: 'Civil Works', name_ar: 'الأعمال المدنية' }],
  reports: ITEMS.map((i) => ({ key: i.key, title_en: i.title_en, title_ar: i.title_ar })), allowed_formats: ['csv', 'pdf', 'email'], updated_by: null, can_edit: true });
// 0.15.8404: the switch "send to company contacts" is OFF until a System Admin turns it ON
const SW = { enabled: false, text_enabled: true, attachments_enabled: false, allowed_types: ['pdf'] as string[], allow_upload: false, allow_executables: false, max_attachment_kb: 5120, version: 1, updated_at: null as string | null };
const FILE_TYPES: Record<string, string> = { pdf: 'document', docx: 'document', xlsx: 'sheet', csv: 'text', txt: 'text', png: 'image', exe: 'executable' };
const swBody = (): ReportsCompanyContacts => ({ enabled: SW.enabled, updated_at: SW.updated_at, updated_by: null, version: SW.version, can_edit: true, text_enabled: SW.text_enabled, attachments_enabled: SW.attachments_enabled, allowed_types: SW.allowed_types, allow_upload: SW.allow_upload, allow_executables: SW.allow_executables, max_attachment_kb: SW.max_attachment_kb, file_types: FILE_TYPES });
async function readSend(request: Request): Promise<{ b: ReportSendContactsInput; file: File | null }> {
  if ((request.headers.get('Content-Type') ?? '').includes('multipart')) {
    const f = await request.formData();
    const file = f.get('file');
    return { b: JSON.parse(String(f.get('payload') ?? '{}')) as ReportSendContactsInput, file: file && typeof file === 'object' ? (file as File) : null };
  }
  return { b: (await request.json().catch((err: unknown) => { console.warn('[p1] swallowed error in handlers.reports.ts:', err instanceof Error ? err.name : 'unknown'); return {}; })) as ReportSendContactsInput, file: null };
}
// 8628: public report links, OFF until a System Admin turns them ON
const PS = { enabled: false, days: 3, version: 1, updated_at: null as string | null };
const psBody = () => ({ enabled: PS.enabled, days: PS.days, updated_at: PS.updated_at, updated_by: null, version: PS.version, can_edit: true });
const SHARES: { id: string; report_key: string; as_of: string; row_count: number; created_by: string; created_by_name: string; created_at: string; expires_at: string; revoked_at: string | null; open_count: number; last_opened_at: string | null; state: 'live' | 'expired' | 'revoked' }[] = [];
const SAMPLE = [['entry', 'T-101', 1], ['approved', 'T-102', 1], ['approved', 'T-103', 2], ['in_review', 'T-104', 2]] as const;

export const reportsHandlers = [
  http.get(`${B}/reports/library`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ groups: GROUPS, items: ITEMS } satisfies ReportLibrary); }),
  http.post(`${B}/reports/:key/run`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const def = ITEMS.find((i) => i.key === params.key);
    if (!def) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] swallowed error in handlers.reports.ts:', err instanceof Error ? err.name : 'unknown'); return {}; })) as { region_id?: number; group_by?: ReportRun['params']['group_by'] };
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.reports.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { region_id?: number; group_by?: ReportRun['params']['group_by']; calc?: unknown[]; join?: { source: string }; canvas?: { code: string; width?: 'narrow' | 'normal' | 'wide' }[]; colours?: { colour: 'red' | 'amber' | 'green' }[] };
    const by = (b.group_by ?? def.group_by) as ReportRun['params']['group_by'];
    const rows = SAMPLE.filter((s) => b.region_id === undefined || s[2] === b.region_id).map((s) => ({ site_code: s[1], region: s[2], state: s[0], created_at: '2026-11-20T08:00:00.000Z', record_type: null, id: s[1], r_state: 'open', qty: 4, done: 2, calc_1: 50 }));
    const groups = new Map<string, number>();
    for (const r of rows) groups.set(String(r[by as 'state' | 'region' | 'site_code'] ?? ''), (groups.get(String(r[by as 'state' | 'region' | 'site_code'] ?? '')) ?? 0) + 1);
    const list = [...groups].map(([key, count]) => ({ key, label: key || '-', count, sums: {} }));
    const all = [
        { code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' as const }, { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'text' as const },
        { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' as const }, { code: 'created_at', label_en: 'Created', label_ar: 'تاريخ الإنشاء', kind: 'date' as const },
        { code: 'qty', label_en: 'Quantity', label_ar: 'الكمية', kind: 'number' as const }, { code: 'done', label_en: 'Done', label_ar: 'المنجز', kind: 'number' as const },
        ...(b.join ? [{ code: 'r_state', label_en: 'Joined: State', label_ar: 'المرتبط: الحالة', kind: 'text' as const }] : []),
        ...(b.calc?.length ? [{ code: 'calc_1', label_en: 'Done %', label_ar: 'المنجز %', kind: 'number' as const }] : []),
    ];
    const placed = (b.canvas ?? []).flatMap((i) => { const c = all.find((x) => x.code === i.code); return c ? [{ ...c, width: i.width ?? 'normal' }] : []; });
    const out: ReportRun = {
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: new Date().toISOString(), freshness: 'live', register: (def as { register?: string }).register ?? 'site_master', brand: { logo: CFG.logo, header_en: CFG.header_en, header_ar: CFG.header_ar },
      params: { region_id: b.region_id ?? null, from: null, to: null, company_id: null, group_by: by },
      columns: placed.length ? placed : all, ...(placed.length ? { available_columns: all } : {}),
      cell_colours: b.colours?.length ? rows.map((_, i) => ({ row: i, column: 'qty', colour: b.colours![0]!.colour })) : undefined,
      rows, truncated: false, groups: list.map((x) => ({ ...x, sums: { qty: x.count * 4, done: x.count * 2 } })), totals: { count: rows.length, sums: { qty: rows.length * 4, done: rows.length * 2 } }, chart: { type: 'bar', series: list.map((x) => ({ label: x.label, value: x.count })) },
    };
    return HttpResponse.json(out);
  }),
  http.post(`${B}/reports/:key/pdf`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!ITEMS.some((i) => i.key === params.key)) return problem(404, 'not_found', 'Not found');
    return new HttpResponse('%PDF-1.4\n%%EOF\n', { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${String(params.key)}.pdf"` } });
  }),
  http.post(`${B}/reports/:key/xlsx`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!ITEMS.some((i) => i.key === params.key)) return problem(404, 'not_found', 'Not found');
    return new HttpResponse('PK', { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${String(params.key)}.xlsx"` } });
  }),
  http.post(`${B}/reports/:key/docx`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!ITEMS.some((i) => i.key === params.key)) return problem(404, 'not_found', 'Not found');
    return new HttpResponse('<html></html>', { headers: { 'Content-Type': 'application/msword', 'Content-Disposition': `attachment; filename="${String(params.key)}.docx"` } });
  }),
  http.post(`${B}/reports/:key/png`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!ITEMS.some((i) => i.key === params.key)) return problem(404, 'not_found', 'Not found');
    return new HttpResponse('PNG', { headers: { 'Content-Type': 'image/png', 'Content-Disposition': `attachment; filename="${String(params.key)}.png"` } });
  }),
  http.get(`${B}/reports/deliveries`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: DELIVERIES } satisfies ReportDeliveries); }),
  http.post(`${B}/reports/:key/send`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const def = ITEMS.find((i) => i.key === params.key);
    if (!def) return problem(404, 'not_found', 'Not found');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] swallowed error in handlers.reports.ts:', err instanceof Error ? err.name : 'unknown'); return {}; })) as ReportSendInput;
    if (!b.recipients?.length) return problem(422, 'validation_failed', 'Pick 1 to 20 recipients.');
    const now = new Date().toISOString();
    const id = `00000000-0000-4000-8000-${String(DELIVERIES.length + 1).padStart(12, '0')}`;
    DELIVERIES.unshift({ id, report_key: def.key, params: {}, as_of: now, row_count: 4, note: b.note ?? null, created_by: '00000000-0000-4000-8000-0000000000aa', created_by_name: 'Demo', created_at: now,
      recipients: b.recipients.map((u) => ({ user_id: u, name: u.slice(-4), status: 'queued' as const, error: null })) });
    return HttpResponse.json({ id, as_of: now, recipients: b.recipients.length }, { status: 201 });
  }),
  http.get(`${B}/reports/deliveries/:id/snapshot`, ({ params }) => {
    const g = guard(); if (g) return g;
    const d = DELIVERIES.find((x) => x.id === params.id);
    if (!d) return problem(404, 'not_found', 'Not found');
    const def = ITEMS.find((i) => i.key === d.report_key)!;
    return HttpResponse.json({
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: d.as_of, freshness: 'live', brand: { logo: CFG.logo, header_en: CFG.header_en, header_ar: CFG.header_ar }, params: { region_id: null, from: null, to: null, company_id: null, group_by: 'state' },
      columns: [{ code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' }], rows: [{ site_code: 'T-101' }], truncated: false,
      groups: [{ key: 'entry', label: 'entry', count: 1, sums: {} }], totals: { count: 1, sums: {} }, chart: { type: 'bar', series: [{ label: 'entry', value: 1 }] },
    } satisfies ReportRun);
  }),
  http.get(`${B}/settings/reports/public-share`, () => { const g = guard(); if (g) return g; return HttpResponse.json(psBody(), { headers: { ETag: `"${PS.version}"` } }); }),
  http.put(`${B}/settings/reports/public-share`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (request.headers.get('If-Match') !== `"${PS.version}"`) return problem(412, 'precondition_failed', 'Stale');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.reports.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as { enabled?: boolean; days?: number; reason?: string };
    if (typeof b.enabled !== 'boolean' || !b.reason || b.reason.trim().length < 3 || !b.days || b.days < 1 || b.days > 14) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    Object.assign(PS, { enabled: b.enabled, days: b.days, version: PS.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(psBody(), { headers: { ETag: `"${PS.version}"` } });
  }),
  http.get(`${B}/reports/shares`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: SHARES }); }),
  http.delete(`${B}/reports/shares/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const x = SHARES.find((r) => r.id === params.id);
    if (!x) return problem(404, 'not_found', 'Not found');
    x.state = 'revoked'; x.revoked_at = new Date().toISOString();
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/reports/:key/share`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!PS.enabled) return problem(403, 'action_forbidden', 'Public report links are switched OFF in Settings > Data > Reports.');
    const def = ITEMS.find((i) => i.key === params.key);
    if (!def) return problem(404, 'not_found', 'Not found');
    const now = new Date(), exp = new Date(now.getTime() + PS.days * 86_400_000).toISOString();
    const id = `00000000-0000-4000-8000-${String(SHARES.length + 101).padStart(12, '0')}`;
    SHARES.unshift({ id, report_key: def.key, as_of: now.toISOString(), row_count: 4, created_by: '00000000-0000-4000-8000-0000000000aa', created_by_name: 'Demo', created_at: now.toISOString(), expires_at: exp, revoked_at: null, open_count: 0, last_opened_at: null, state: 'live' });
    return HttpResponse.json({ id, expires_at: exp, as_of: now.toISOString(), path: `/public/reports/${'a'.repeat(43)}` }, { status: 201 });
  }),
  http.get(`${B}/settings/reports/company-contacts`, () => { const g = guard(); if (g) return g; return HttpResponse.json(swBody(), { headers: { ETag: `"${SW.version}"` } }); }),
  http.put(`${B}/settings/reports/company-contacts`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (request.headers.get('If-Match') !== `"${SW.version}"`) return problem(412, 'precondition_failed', 'Stale');
    const { reason, ...b } = (await request.json().catch((err: unknown) => { console.warn('[p1] swallowed error in handlers.reports.ts:', err instanceof Error ? err.name : 'unknown'); return {}; })) as { enabled?: boolean; reason?: string; max_attachment_kb?: number; allowed_types?: string[] } & Record<string, unknown>;
    if (typeof b.enabled !== 'boolean' || !reason || reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    if (b.max_attachment_kb !== undefined && (b.max_attachment_kb < 100 || b.max_attachment_kb > 10240)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/max_attachment_kb', code: 'out_of_range' }] });
    if (b.allowed_types?.some((x) => !(x in FILE_TYPES))) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/allowed_types', code: 'unknown_type' }] });
    Object.assign(SW, { ...b, version: SW.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(swBody(), { headers: { ETag: `"${SW.version}"` } });
  }),
  // what the send form offers for one company (needs the switch ON)
  http.get(`${B}/reports/company-contacts/options`, () => {
    const g = guard(); if (g) return g;
    if (!SW.enabled) return HttpResponse.json({ enabled: false, text_enabled: SW.text_enabled, attachments_enabled: false, allowed_types: [], allow_upload: false, pdf_available: false, max_attachment_kb: SW.max_attachment_kb, contacts: [] });
    return HttpResponse.json({ enabled: true, text_enabled: SW.text_enabled, attachments_enabled: SW.attachments_enabled, allowed_types: SW.allowed_types, allow_upload: SW.allow_upload && SW.attachments_enabled, pdf_available: true, max_attachment_kb: SW.max_attachment_kb, contacts: [] });
  }),
  // a notice to saved company contacts (JSON, or multipart with `payload` and `file`): refused while the switch is OFF, before anything else
  http.post(`${B}/reports/:key/send-contacts/preview-file`, () => { const g = guard(); if (g) return g; if (!SW.enabled) return problem(403, 'action_forbidden', 'Sending to company contacts is switched off (Settings > Data > Reports).'); return new HttpResponse('%PDF-1.4\n%%EOF', { headers: { 'Content-Type': 'application/pdf' } }); }),
  http.post(`${B}/reports/:key/send-contacts/preview`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!SW.enabled) return problem(403, 'action_forbidden', 'Sending to company contacts is switched off (Settings > Data > Reports).');
    const def = ITEMS.find((i) => i.key === params.key);
    if (!def) return problem(404, 'not_found', 'Not found');
    const { b, file } = await readSend(request);
    if (!b.contact_ids?.length) return problem(422, 'validation_failed', 'Pick 1 to 20 contacts.');
    const fmt = b.format ?? 'text';
    if (fmt !== 'text' && !SW.attachments_enabled) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/format', code: 'attachments_off' }] });
    const attachment = fmt === 'pdf' ? { filename: `${def.key}.pdf`, size_bytes: 2048, source: 'generated' as const } : fmt === 'upload' && file ? { filename: file.name, size_bytes: file.size, source: 'upload' as const } : null;
    return HttpResponse.json({ subject: `Report: ${def.title_en}`, body: `${def.title_en}${b.note ? `\n\n${b.note}` : ''}`, format: fmt, attachment, recipients: b.contact_ids.map((c) => ({ id: c, name: 'Contact', email: 'contact@example.test' })) });
  }),
  http.post(`${B}/reports/:key/send-contacts`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!SW.enabled) return problem(403, 'action_forbidden', 'Sending to company contacts is switched off (Settings > Data > Reports).');
    const def = ITEMS.find((i) => i.key === params.key);
    if (!def) return problem(404, 'not_found', 'Not found');
    const { b } = await readSend(request);
    if (!b.contact_ids?.length) return problem(422, 'validation_failed', 'Pick 1 to 20 contacts.');
    if ((b.format ?? 'text') !== 'text' && !SW.attachments_enabled) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/format', code: 'attachments_off' }] });
    const now = new Date().toISOString();
    const id = `00000000-0000-4000-8000-${String(DELIVERIES.length + 1).padStart(12, '0')}`;
    DELIVERIES.unshift({ id, report_key: def.key, params: {}, as_of: now, row_count: 4, note: b.note ?? null, created_by: '00000000-0000-4000-8000-0000000000aa', created_by_name: 'Demo', created_at: now,
      recipients: [], contacts: b.contact_ids.map((c) => ({ contact_id: c, name: 'Contact', company: 'Company', status: 'queued' as const, error: null })) });
    return HttpResponse.json({ id, as_of: now, contacts: b.contact_ids.length }, { status: 201 });
  }),
  http.get(`${B}/reports/schedules`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ unattended: false, items: SCHEDULES }); }),
  http.put(`${B}/reports/schedules`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] swallowed error in handlers.reports.ts:', err instanceof Error ? err.name : 'unknown'); return {}; })) as ReportScheduleInput;
    if (!ITEMS.some((i) => i.key === b.report_key)) return problem(404, 'not_found', 'Not found');
    if (!b.recipients?.length || (b.cadence === 'weekly' && b.weekday === undefined) || (b.cadence === 'monthly' && b.day_of_month === undefined)) return problem(422, 'validation_failed', 'Check the cadence and the recipients.');
    const item: ReportSchedule = { id: b.id ?? `00000000-0000-4000-8000-${String(SCHEDULES.length + 101).padStart(12, '0')}`, name: b.name, report_key: b.report_key, params: b.params ?? {}, recipients: b.recipients, contact_ids: b.contact_ids ?? [], note: b.note ?? null,
      cadence: b.cadence, weekday: b.weekday ?? null, day_of_month: b.day_of_month ?? null, enabled: b.enabled ?? true, owner_id: '00000000-0000-4000-8000-0000000000aa', last_run_at: null, last_error: null, last_delivery_id: null, alert: b.alert ?? null, last_alert_hit: null, last_alert_value: null, next_due_at: new Date(Date.now() + 86_400_000).toISOString() };
    SCHEDULES = b.id ? SCHEDULES.map((x) => (x.id === b.id ? item : x)) : [...SCHEDULES, item];
    return HttpResponse.json(item);
  }),
  http.get(`${B}/reports/designs`, ({ request }) => {
    const g = guard(); if (g) return g;
    const k = new URL(request.url).searchParams.get('report_key');
    return HttpResponse.json({ items: DESIGNS.filter((d) => !k || d.report_key === k) });
  }),
  http.put(`${B}/reports/designs`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] handlers.reports.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return ({}); })) as ReportDesignInput;
    if (!ITEMS.some((i) => i.key === b.report_key)) return problem(404, 'not_found', 'Not found');
    if (!b.name?.trim()) return problem(422, 'validation_failed', 'A name is required.');
    const item: ReportDesign = { id: b.id ?? `00000000-0000-4000-8000-${String(DESIGNS.length + 301).padStart(12, '0')}`, report_key: b.report_key, name: b.name.trim(), options: b.options ?? {}, shared: b.shared ?? false, mine: true, owner_name: 'Me', updated_at: new Date().toISOString() };
    DESIGNS = b.id ? DESIGNS.map((x) => (x.id === b.id ? item : x)) : [...DESIGNS, item];
    return HttpResponse.json(item);
  }),
  http.delete(`${B}/reports/designs/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!DESIGNS.some((d) => d.id === params.id)) return problem(404, 'not_found', 'Not found');
    DESIGNS = DESIGNS.filter((d) => d.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
  http.delete(`${B}/reports/schedules/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (!SCHEDULES.some((x) => x.id === params.id)) return problem(404, 'not_found', 'Not found');
    SCHEDULES = SCHEDULES.filter((x) => x.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${B}/settings/reports`, () => { const g = guard(); if (g) return g; return HttpResponse.json(cfgBody(), { headers: { ETag: `"${CFG.version}"` } }); }),
  http.put(`${B}/settings/reports`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (request.headers.get('If-Match') !== `"${CFG.version}"`) return problem(412, 'precondition_failed', 'Stale');
    const b = (await request.json().catch((err: unknown) => { console.warn('[p1] swallowed error in handlers.reports.ts:', err instanceof Error ? err.name : 'unknown'); return {}; })) as { reason?: string; row_limit?: number; retention_days?: number } & Partial<typeof CFG>;
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    if (!Number.isInteger(b.row_limit) || (b.row_limit as number) < 100 || (b.row_limit as number) > 5000) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/row_limit', code: 'out_of_range' }] });
    Object.assign(CFG, { logo: !!b.logo, header_en: b.header_en ?? '', header_ar: b.header_ar ?? '', formats: b.formats ?? {}, row_limit: b.row_limit, hidden: b.hidden ?? [], retention_days: b.retention_days ?? 365, version: CFG.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(cfgBody(), { headers: { ETag: `"${CFG.version}"` } });
  }),
];
