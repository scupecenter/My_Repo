import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import { db, save, viewer } from './db';
import { guard, problem } from './handlers';

/** Contract 0.15.331: the supplier companies of the invoice picker (0407) and the editable register rules, as register_rule_catalogue, reg_rules_json and admin_register_rules decide them. Synthetic. */
const CATALOGUE = [
  { register_key: 'invoices', key: 'currency', type: 'text', default: 'LYD', label_en: 'Invoice currency', label_ar: 'عملة الفواتير' },
  { register_key: 'invoices', key: 'order_required', type: 'boolean', default: false, label_en: 'An invoice must name its Procurement order', label_ar: 'الفاتورة يجب أن تحدد أمر المشتريات' },
  { register_key: 'invoices', key: 'supplier_required', type: 'boolean', default: false, label_en: 'An invoice must name its supplier company', label_ar: 'المورّد يجب أن يكون شركة في سجل المقاولين' },
  { register_key: 'financial_advances', key: 'currency', type: 'text', default: 'LYD', label_en: 'Currency of the advances', label_ar: 'عملة العهد' },
  { register_key: 'financial_advances', key: 'master_export', type: 'boolean', default: true, label_en: 'Include this register in the Master workbook (the Master template changes: download it again)', label_ar: 'تضمين هذا السجل في ملف الماستر (يتغير قالب الماستر: نزّله من جديد)' },
] as const;
const OTHER: Record<string, Record<string, unknown>> = { procurement: { scope_rows: { HLC: 'procurement_hlc' }, refused_scopes: { GECOL: 'gecol' } } };
const fresh = (): Record<string, { rules: Record<string, unknown>; version: number }> => ({
  invoices: { rules: { currency: 'LYD', order_required: false, supplier_required: false }, version: 1 },
  financial_advances: { rules: { currency: 'LYD', master_export: false }, version: 1 },
  procurement: { rules: { scope_rows: { HLC: 'procurement_hlc' }, refused_scopes: { GECOL: 'gecol' } }, version: 1 },
});
const RULES = fresh();
const NAMES: Record<string, [string, string]> = { invoices: ['Invoices', 'الفواتير'], financial_advances: ['Financial Advances', 'العهد المالية'], procurement: ['Procurement', 'المشتريات'] };
const isAdmin = () => viewer()?.key === 'pm';
const forbidden = () => problem(403, 'action_forbidden', 'You are not allowed to do this.');

/** Contract 0.15.648 (migration 0772): the link fill rules, as register_link_fills_json and admin_save_register_link_fills decide them. Synthetic, seeded empty. */
type LfRow = { register_key: string; link_field: string; target_field: string; source_field: string; sort_order: number; is_active: boolean };
/** 5122 (C3-01): the seeded delivery and invoice rules, all OFF - the owner turns each on in Settings. */
const lfRows0 = (): LfRow[] => [
  { register_key: 'invoices', link_field: 'procurement_record_id', target_field: 'latest_invoice_no', source_field: 'invoice_no', sort_order: 10, is_active: false },
  { register_key: 'invoices', link_field: 'procurement_record_id', target_field: 'latest_invoice_date', source_field: 'invoice_date', sort_order: 20, is_active: false },
  { register_key: 'warehouse', link_field: 'procurement_order_id', target_field: 'delivered_date', source_field: 'doc_date', sort_order: 30, is_active: false },
];
let lf: LfRow[] = lfRows0();
let lfVersion = 0;
const LF_LINKS = [
  { register_key: 'invoices', link_field: 'procurement_record_id', target_register: 'procurement',
    source_fields: [{ code: 'invoice_no', label_en: 'Invoice No.', label_ar: 'رقم الفاتورة', field_type: 'text' }, { code: 'invoice_date', label_en: 'Invoice Date', label_ar: 'تاريخ الفاتورة', field_type: 'date' }],
    target_fields: [{ code: 'latest_invoice_no', label_en: 'Latest invoice No.', label_ar: 'رقم آخر فاتورة', field_type: 'text' }, { code: 'latest_invoice_date', label_en: 'Latest invoice date', label_ar: 'تاريخ آخر فاتورة', field_type: 'date' }] },
  { register_key: 'warehouse', link_field: 'procurement_order_id', target_register: 'procurement',
    source_fields: [{ code: 'doc_date', label_en: 'Date', label_ar: 'التاريخ', field_type: 'date' }],
    target_fields: [{ code: 'delivered_date', label_en: 'Delivered date', label_ar: 'تاريخ التسليم', field_type: 'date' }] },
];
const lfBody = () => ({ rows: lf, links: LF_LINKS, version: lfVersion, can_edit: isAdmin() });
/** Contract 0.15.646 (migration 0770): the task source rules, as register_task_sources_json and admin_save_register_task_sources decide them. Synthetic. */
type TsrRow = { register_key: string; task_code: string; date_field: string; data_eq: Record<string, string>; data_in: Record<string, string[]>; sort_order: number; is_active: boolean };
const tsrRows0 = (): TsrRow[] => [
  { register_key: 'procurement', task_code: 'B1', date_field: 'pr_date', data_eq: {}, data_in: { scope: ['CW', 'Tower Erection', 'Site Adaption'] }, sort_order: 10, is_active: true },
  { register_key: 'procurement', task_code: 'B2', date_field: 'po_wo_date', data_eq: {}, data_in: { scope: ['CW', 'Tower Erection', 'Site Adaption'] }, sort_order: 20, is_active: true },
];
let tsr = tsrRows0();
let tsrVersion = 2;
const TSR_REGISTERS = [{ register_key: 'procurement', name_en: 'Procurement (PR / PO / WO)', name_ar: 'المشتريات (PR / PO / WO)', fields: [
  { code: 'scope', label_en: 'Scope', label_ar: 'النطاق', field_type: 'list', options: ['CW', 'Tower Erection', 'Site Adaption'] },
  { code: 'pr_date', label_en: 'PR Date', label_ar: 'تاريخ طلب الشراء', field_type: 'date', options: null },
  { code: 'po_wo_date', label_en: 'PO / WO Date', label_ar: 'تاريخ أمر الشراء / العمل', field_type: 'date', options: null },
  { code: 'order_status', label_en: 'Order Status', label_ar: 'حالة الطلب', field_type: 'list', options: ['Open', 'Delivered', 'Closed'] },
] }];
const TSR_TASKS = [{ code: 'B1', name_en: 'Purchase request', name_ar: 'طلب الشراء' }, { code: 'B2', name_en: 'Order issued', name_ar: 'إصدار الأمر' }, { code: 'B3', name_en: 'Access permit', name_ar: 'تصريح الدخول' }];
const tsrBody = () => ({ rows: tsr, registers: TSR_REGISTERS, tasks: TSR_TASKS, version: tsrVersion, can_edit: isAdmin() });
export const resetRegisterRules = () => { Object.assign(RULES, fresh()); lf = lfRows0(); lfVersion = 0; tsr = tsrRows0(); tsrVersion = 2; };

export const registerRulesHandlers = [
  http.get(`${B}/settings/task-source-rules`, () => {
    const g = guard();
    if (g) return g;
    if (!isAdmin()) return forbidden();
    return HttpResponse.json(tsrBody(), { headers: { ETag: `"${tsrVersion}"` } });
  }),
  http.put(`${B}/settings/task-source-rules`, async ({ request }) => {
    const g = guard();
    if (g) return g;
    if (!isAdmin()) return forbidden();
    const b = (await request.json()) as { reason?: string; rows?: TsrRow[] };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    for (const n of b.rows ?? []) {
      const o = tsr.find((x) => x.register_key === n.register_key && x.task_code === n.task_code);
      if (o) Object.assign(o, n); else tsr.push({ ...n, data_eq: n.data_eq ?? {}, data_in: n.data_in ?? {}, sort_order: tsr.length * 10 + 10 });
    }
    tsrVersion += 1;
    return HttpResponse.json(tsrBody(), { headers: { ETag: `"${tsrVersion}"` } });
  }),
  http.get(`${B}/registers/invoices/supplier-options`, () => {
    const g = guard();
    if (g) return g;
    return HttpResponse.json({ items: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Sham Contracting', type: 'cw_contractor' }] });
  }),
  http.get(`${B}/settings/register-rules`, () => {
    const g = guard();
    if (g) return g;
    if (!isAdmin()) return forbidden();
    return HttpResponse.json({ catalogue: CATALOGUE, items: Object.entries(RULES).map(([k, v]) => ({ register_key: k, name_en: NAMES[k]![0], name_ar: NAMES[k]![1], rules: v.rules, other: OTHER[k] ?? {}, version: v.version })) });
  }),
  http.put(`${B}/settings/register-rules/:key`, async ({ params, request }) => {
    const g = guard();
    if (g) return g;
    if (!isAdmin()) return forbidden();
    const s = RULES[String(params.key)];
    if (!s) return problem(404, 'not_found', 'The register does not exist.');
    const b = (await request.json()) as { rules?: Record<string, unknown>; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    for (const [k, v] of Object.entries(b.rules ?? {})) {
      const spec = CATALOGUE.find((c) => c.register_key === params.key && c.key === k);
      if (!spec) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/rules/${k}`, code: 'unknown_rule' }] });
      if (typeof v !== (spec.type === 'boolean' ? 'boolean' : 'string')) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/rules/${k}`, code: 'invalid' }] });
    }
    s.rules = { ...s.rules, ...b.rules };
    s.version += 1;
    return HttpResponse.json({ register_key: params.key, rules: s.rules, version: s.version }, { headers: { ETag: `"${s.version}"` } });
  }),
  http.get(`${B}/settings/link-fills`, () => {
    const g = guard();
    if (g) return g;
    if (!isAdmin()) return forbidden();
    return HttpResponse.json(lfBody(), { headers: { ETag: `"${lfVersion}"` } });
  }),
  http.put(`${B}/settings/link-fills`, async ({ request }) => {
    const g = guard();
    if (g) return g;
    if (!isAdmin()) return forbidden();
    const b = (await request.json()) as { reason?: string; rows?: LfRow[] };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    lf = (b.rows ?? []).map((r, i) => ({ ...r, sort_order: i * 10 + 10 }));
    lfVersion += 1;
    return HttpResponse.json(lfBody(), { headers: { ETag: `"${lfVersion}"` } });
  }),
  // 9403 (C3-01): picking a linked record applies the active fills at once (same rules as the approval trigger: entry targets, empty fields only).
  http.post(`${B}/registers/:key/link-fills/apply`, async ({ params, request }) => {
    const g = guard();
    if (g) return g;
    const b = (await request.json()) as { link_field?: string; target?: string; source_id?: string };
    const link = LF_LINKS.find((l) => l.register_key === params.key && l.link_field === b.link_field);
    if (!link) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/link_field', code: 'invalid' }] });
    const filled: { field: string; value: unknown }[] = [];
    const rec = db().reg.records.find((r) => (r.id === b.target || r.entity_id === b.target) && r.register_key === link.target_register);
    // like the door: the values come only from the stored source record, never from the caller
    const srcRec = db().reg.records.find((r) => (r.id === b.source_id || r.entity_id === b.source_id) && r.register_key === params.key);
    // like the door: the stored source record must really name the linked record in its link field
    const linked = srcRec && (srcRec.data[b.link_field ?? ''] === rec?.id || srcRec.data[b.link_field ?? ''] === rec?.entity_id);
    if (rec && rec.state === 'entry' && srcRec && linked) {
      const data = rec.data as Record<string, unknown>;
      for (const r of lf.filter((x) => x.register_key === params.key && x.link_field === b.link_field && x.is_active)) {
        const v = srcRec.data[r.source_field];
        if (v === undefined || v === null || v === '') continue;
        const cur = data[r.target_field];
        if (cur !== undefined && cur !== null && cur !== '') continue;
        data[r.target_field] = v;
        filled.push({ field: r.target_field, value: v });
      }
      if (filled.length) save();
    }
    return HttpResponse.json({ filled });
  }),
];
