import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import { stepUpValid, viewer } from './db';
import { guard, problem, stepUp } from './handlers';
import { SITE_FIELD_ID, SITE_FIELD_USED_ID } from './handlers.siteColumns';

/**
 * Contract 0.15.264/0.15.267: the custom field definitions. The site pair feeds the Studio (a column source); task, milestone and gate fields are the
 * store Settings > Workflow > Fields manages. Only the System Admin (account `pm`) writes; every write checks the reason, the version (If-Match) and the
 * step-up, in that order. A field is never deleted: PATCH is_active.
 */
interface MockField {
  id: string; entity_type: string; task_code: string | null; code: string; label_en: string; label_ar: string | null; data_type: string;
  required: boolean; validation: Record<string, unknown> | null; default_value: unknown; section: string | null; sort_order: number;
  in_templates: boolean; in_exports: boolean; in_list_filters: boolean; master_export_column: string | null; is_active: boolean; version: number;
  list_values?: { value: string; label_en: string; label_ar: string | null; is_active: boolean }[];
}

let seq = 100;
const seed = (): MockField[] => [
  { id: SITE_FIELD_ID, entity_type: 'site', task_code: null, code: 'tower_owner', label_en: 'Tower owner', label_ar: null, data_type: 'text', required: false, validation: null, default_value: null, section: null, sort_order: 0, in_templates: false, in_exports: false, in_list_filters: false, master_export_column: null, is_active: true, version: 1 },
  { id: SITE_FIELD_USED_ID, entity_type: 'site', task_code: null, code: 'near_airport', label_en: 'Near airport', label_ar: null, data_type: 'text', required: false, validation: null, default_value: null, section: null, sort_order: 1, in_templates: false, in_exports: true, in_list_filters: false, master_export_column: 'GH', is_active: true, version: 1 },
  { id: 'f1000000-0000-4000-8000-000000000011', entity_type: 'task', task_code: null, code: 'crew_size', label_en: 'Crew size', label_ar: 'عدد الطاقم', data_type: 'number', required: false, validation: { min: 1, max: 50 }, default_value: null, section: null, sort_order: 0, in_templates: false, in_exports: true, in_list_filters: false, master_export_column: null, is_active: true, version: 1 },
  { id: 'f1000000-0000-4000-8000-000000000012', entity_type: 'task', task_code: 'A1', code: 'sar_result', label_en: 'SAR result', label_ar: null, data_type: 'list', required: true, validation: null, default_value: null, section: 'Survey', sort_order: 1, in_templates: true, in_exports: false, in_list_filters: true, master_export_column: null, is_active: true, version: 1,
    list_values: [{ value: 'pass', label_en: 'Pass', label_ar: 'ناجح', is_active: true }, { value: 'fail', label_en: 'Fail', label_ar: 'راسب', is_active: true }] },
  { id: 'f1000000-0000-4000-8000-000000000013', entity_type: 'task', task_code: null, code: 'old_note', label_en: 'Old note', label_ar: null, data_type: 'text', required: false, validation: null, default_value: null, section: null, sort_order: 9, in_templates: false, in_exports: false, in_list_filters: false, master_export_column: null, is_active: false, version: 3 },
  { id: 'f1000000-0000-4000-8000-000000000021', entity_type: 'milestone', task_code: null, code: 'handover_ref', label_en: 'Handover reference', label_ar: null, data_type: 'text', required: false, validation: null, default_value: null, section: null, sort_order: 0, in_templates: false, in_exports: false, in_list_filters: false, master_export_column: null, is_active: true, version: 1 },
  { id: 'f1000000-0000-4000-8000-000000000031', entity_type: 'gate', task_code: null, code: 'permit_no', label_en: 'Permit number', label_ar: 'رقم التصريح', data_type: 'text', required: true, validation: { pattern: '^P-[0-9]+$' }, default_value: null, section: null, sort_order: 0, in_templates: false, in_exports: false, in_list_filters: false, master_export_column: null, is_active: true, version: 1 },
];
let fields = seed();
export const resetCustomFieldsMock = () => { fields = seed(); seq = 100; };

const canAdmin = () => viewer()?.key === 'pm';
const reasonOk = (b: { reason?: unknown }) => typeof b.reason === 'string' && b.reason.trim().length >= 3;
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
const dto = (f: MockField) => ({
  id: f.id, entity_type: f.entity_type, task_code: f.task_code, code: f.code, label_en: f.label_en, label_ar: f.label_ar,
  data_type: f.data_type === 'bool' ? 'yes_no' : f.data_type, required: f.required,
  ...(f.validation ? { validation: f.validation } : {}),
  ...(f.default_value !== null && f.default_value !== undefined ? { default_value: f.default_value } : {}),
  section: f.section, sort_order: f.sort_order,
  ...(f.list_values ? { list_values: f.list_values } : {}),
  in_templates: f.in_templates, in_exports: f.in_exports, in_list_filters: f.in_list_filters,
  master_export_column: f.master_export_column, is_active: f.is_active, version: f.version,
});
const one = (f: MockField, status = 200) => HttpResponse.json(dto(f), { status, headers: { ETag: `"${f.version}"` } });

export const customFieldHandlers = [
  http.get(`${B}/custom-fields`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url);
    const entity = u.searchParams.get('entity_type');
    const taskCode = u.searchParams.get('task_code');
    const includeInactive = u.searchParams.get('include_inactive') === 'true';
    let items = fields;
    if (entity) items = items.filter((f) => f.entity_type === entity);
    if (includeInactive && !canAdmin()) return problem(403, 'action_forbidden', 'Only a System Admin, or a delegate of the custom fields for all regions, reads the inactive fields.');
    if (taskCode) items = items.filter((f) => f.task_code === taskCode);
    if (!includeInactive) items = items.filter((f) => f.is_active);
    items = [...items].sort((a, b) => a.entity_type.localeCompare(b.entity_type) || a.sort_order - b.sort_order || (a.code < b.code ? -1 : 1));
    return HttpResponse.json({ items: items.map(dto), field_set_version: 7 });
  }),
  http.get(`${B}/custom-fields/:id`, ({ params, request }) => {
    const g = guard(); if (g) return g;
    const f = fields.find((x) => x.id === params.id);
    if (!f) return problem(404, 'not_found', 'Field not found');
    void request;
    return one(f);
  }),
  http.post(`${B}/custom-fields`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!canAdmin()) return problem(403, 'module_forbidden', 'Only a System Admin manages fields');
    const b = (await request.json()) as Partial<MockField> & { reason?: string };
    if (!reasonOk(b)) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required', { errors: [{ path: 'reason', code: 'too_short' }] });
    if (!stepUpValid()) return stepUp();
    if (!b.entity_type || !b.code || !CODE.test(b.code)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: 'code', code: 'invalid' }] });
    if (!b.label_en || !String(b.label_en).trim()) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: 'label_en', code: 'required' }] });
    if (fields.some((f) => f.entity_type === b.entity_type && f.code === b.code)) return problem(409, 'duplicate_code', 'A field with this code exists for this record kind');
    const f: MockField = {
      id: `f1000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
      entity_type: b.entity_type, task_code: b.task_code ?? null, code: b.code, label_en: b.label_en, label_ar: b.label_ar ?? null,
      data_type: b.data_type ?? 'text', required: b.required === true, validation: b.validation ?? null, default_value: b.default_value ?? null,
      section: b.section ?? null, sort_order: typeof b.sort_order === 'number' ? b.sort_order : 0,
      in_templates: b.in_templates === true, in_exports: b.in_exports === true, in_list_filters: b.in_list_filters === true,
      master_export_column: null, is_active: true, version: 1,
      ...(b.list_values ? { list_values: b.list_values } : {}),
    };
    fields.push(f);
    return one(f, 201);
  }),
  http.patch(`${B}/custom-fields/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!canAdmin()) return problem(403, 'module_forbidden', 'Only a System Admin manages fields');
    const f = fields.find((x) => x.id === params.id);
    if (!f) return problem(404, 'not_found', 'Field not found');
    const b = (await request.json()) as Partial<MockField> & { reason?: string };
    if (!reasonOk(b)) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required', { errors: [{ path: 'reason', code: 'too_short' }] });
    if (!stepUpValid()) return stepUp();
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (Number(h.replace(/"/g, '')) !== f.version) return problem(412, 'precondition_failed', 'The field changed; reload and retry');
    if (b.label_en !== undefined) f.label_en = b.label_en;
    if (b.label_ar !== undefined) f.label_ar = b.label_ar;
    if (b.required !== undefined) f.required = b.required === true;
    if (b.validation !== undefined) f.validation = b.validation;
    if (b.default_value !== undefined) f.default_value = b.default_value;
    if (b.section !== undefined) f.section = b.section;
    if (b.sort_order !== undefined) f.sort_order = b.sort_order ?? 0;
    if (b.list_values !== undefined) f.list_values = b.list_values;
    if (b.in_templates !== undefined) f.in_templates = b.in_templates === true;
    if (b.in_exports !== undefined) f.in_exports = b.in_exports === true;
    if (b.in_list_filters !== undefined) f.in_list_filters = b.in_list_filters === true;
    if (b.is_active !== undefined) f.is_active = b.is_active === true;
    f.version += 1;
    return one(f);
  }),
];
