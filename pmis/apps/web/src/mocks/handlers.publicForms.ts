// MSW handlers for public intake forms (I-5, migration 4243): the anonymous form page and the admin settings. Synthetic data only.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { PublicFormAdmin, PublicFormDefinition, PublicFormsSettings } from '@/api/publicForms';
import { guard, problem } from './handlers';

const B = API_BASE;
const settings: PublicFormsSettings = { enabled: false, honeypot: true, per_form_per_hour: 20, per_ip_per_hour: 10, max_pending: 200, max_value_chars: 1000, updated_at: null, updated_by: null, version: 1, can_edit: true };
const forms: PublicFormAdmin[] = [];
const def: PublicFormDefinition = { register_key: 'snags', name: 'Report a defect', expires_at: null, max_value_chars: 1000, fields: [{ code: 'title', label_en: 'Title', label_ar: 'العنوان', field_type: 'text', required: true }] };
const noForm = () => problem(404, 'form_invalid', 'This form is not available', { detail: 'This form is not available.' });

export const publicFormHandlers = [
  http.get(`${B}/public/forms/:token`, ({ params }) => (settings.enabled && params.token === 'mock-form-token' ? HttpResponse.json(def) : noForm())),
  http.post(`${B}/public/forms/:token/submit`, async ({ params, request }) => {
    if (!settings.enabled || params.token !== 'mock-form-token') return noForm();
    const b = (await request.json()) as { data?: Record<string, unknown> };
    if (!String(b.data?.title ?? '').trim()) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/title', code: 'required' }] });
    return HttpResponse.json({ ok: true }, { status: 201 });
  }),
  http.get(`${B}/settings/public-forms`, () => guard() ?? HttpResponse.json(settings)),
  http.get(`${B}/public-forms`, () => guard() ?? HttpResponse.json(forms)),
  http.get(`${B}/public-forms/submissions`, () => guard() ?? HttpResponse.json([])),
];
export const setMockPublicForms = (on: boolean) => { settings.enabled = on; };
