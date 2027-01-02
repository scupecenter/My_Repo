// MSW handlers: the template mapping screen (/template-mapping), the import aliases (/import-aliases) and the historical-load waiver settings.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { ImportAlias, TemplateMappingChange, TemplateTaskField } from '@/api/templateMapping';
import { db, stepUpValid, viewer } from './db';
import { guard, page, problem, stepUp } from './handlers';
import { uid } from './ids';
import { isSystemAdmin, waiver, waiverToday, waiverView } from './waiverData';

const B = API_BASE;

interface State { fields: TemplateTaskField[]; aliases: Record<'region' | 'role' | 'site' | 'contractor' | 'user', ImportAlias[]> }
const states = new WeakMap<object, State>();
const now = () => new Date().toISOString();

const seedFields = (): TemplateTaskField[] => [
  { id: 'f-b4-act', task_code: 'B4', field_key: 'actual_date', label: 'CW Survey Actual', field_type: 'date', master_col: 'AO', master_header: 'CW Survey & Analysis Report / Actual Date', read_only: false, is_active: true, scenarios: null, projection: null },
  { id: 'f-b8-act', task_code: 'B8', field_key: 'actual_date', label: 'CW MOS Actual', field_type: 'date', master_col: 'AZ', master_header: 'CW MOS / Actual Date', read_only: false, is_active: true, scenarios: null, projection: null },
  { id: 'f-b9-act', task_code: 'B9', field_key: 'actual_date', label: 'Actual Date', field_type: 'date', master_col: 'AZ', master_header: 'CW MOS / Actual Date', read_only: false, is_active: true, scenarios: null, projection: null },
  { id: 'f-b10-as', task_code: 'B10', field_key: 'actual_start', label: 'Actual Start', field_type: 'date', master_col: 'BL', master_header: 'CW Installation Status / Actual Start Date', read_only: false, is_active: true, scenarios: null, projection: 'earliest' },
  { id: 'f-b7-sub', task_code: 'B7', field_key: 'submitted_date', label: 'CW DN Submitted', field_type: 'date', master_col: 'AT', master_header: 'CW DN / Submitted Date', read_only: true, is_active: true, scenarios: null, projection: null },
];
const alias = (kind: 'region' | 'role' | 'site' | 'contractor' | 'user', label: string, target: string | null, target_name: string | null, status: 'mapped' | 'ambiguous' | 'unmapped', note: string | null = null): ImportAlias =>
  ({ kind, alias: label.toLowerCase(), label, target, target_name, status, is_active: true, note, updated_at: '2026-11-04T08:00:00Z' });

function st(): State {
  const key = db() as unknown as object;
  let s = states.get(key);
  if (!s) {
    s = {
      fields: seedFields(),
      aliases: {
        region: [alias('region', 'Tripoli Area', '1', 'Tripoli', 'mapped'), alias('region', 'Benghazi Area', '5', 'Benghazi', 'mapped')],
        role: [alias('role', 'Team Lead (CW)', null, null, 'unmapped', 'proposal: CW Team Lead (awaiting owner approval, Q8)'), alias('role', 'Site Engineer', null, null, 'ambiguous', 'CW or TE is not known (Q8)')],
        site: [alias('site', 'tripoli central', 'TRP-001', 'Tripoli Central', 'mapped')],
        contractor: [],
        user: [],
      },
    };
    states.set(key, s);
  }
  return s;
}


export const templateMappingHandlers = [
  http.get(`${B}/settings/historical-waiver`, () => { const g = guard(); if (g) return g; return HttpResponse.json(waiverView()); }),
  http.put(`${B}/settings/historical-waiver`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isSystemAdmin()) return problem(403, 'action_forbidden', 'Action not allowed', { detail: 'Only a System Admin can open or close the historical-load waiver.' });
    if (!stepUpValid()) return stepUp();
    const b = await request.json() as { open?: unknown; cutoff_date?: string; reason?: string } & Record<string, unknown>;
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['open', 'cutoff_date', 'reason'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_field' });
    if (typeof b.open !== 'boolean') errs.push({ path: '/open', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.open === true) {
      if (!b.cutoff_date) errs.push({ path: '/cutoff_date', code: 'required' });
      else if (b.cutoff_date > waiverToday()) errs.push({ path: '/cutoff_date', code: 'in_the_future' });
    }
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs as never });
    const w = waiver();
    if (b.open && w.open) return problem(409, 'invalid_transition', 'Not possible now', { detail: 'The waiver is already open. Close it first to open it again with another cutoff date.' });
    if (!b.open && !w.open) return problem(409, 'invalid_transition', 'Not possible now', { detail: 'The waiver is not open.' });
    if (b.open) Object.assign(w, { open: true, cutoff_date: b.cutoff_date!, opened_at: now(), expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(), reason: b.reason!.trim(), opened_by: uid(viewer()?.employee_id ?? '1001'), closed_at: null, closed_how: null });
    else Object.assign(w, { open: false, cutoff_date: null, closed_at: now(), closed_how: 'manual' });
    return HttpResponse.json(waiverView());
  }),
  http.get(`${B}/template-mapping`, () => guard() ?? HttpResponse.json({
    fields: st().fields, can_edit: isAdmin(),
    master_columns: [{ letter: 'AO', header: 'CW Survey & Analysis Report / Actual Date', owner: 'task', fields: 1 }, { letter: 'V', header: 'Milestone / Site Release Date', owner: 'calc', fields: 1 }],
    tasks: [{ code: 'B4', name_en: 'CW survey', name_ar: null, stream: 'CW', mode: 'edit' }, { code: 'B7', name_en: 'Layout approval and CW DN', name_ar: null, stream: 'CW', mode: 'edit' }],
  })),
  http.post(`${B}/template-mapping`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Action not allowed');
    const body = await request.json() as { changes: TemplateMappingChange[]; reason: string; dry_run?: boolean };
    if (!body.reason || body.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required', message: 'A reason is required.' }] });
    const errs = body.changes.flatMap((c, i) => (c.op === 'upsert' && c.read_only === false && !/^(planned_date|actual_start|actual_date|v:)/.test(c.field_key)
      ? [{ path: `/changes/${i}/read_only`, code: 'calculated_field', message: 'This field is set by the workflow, calculated or owned by a register: it stays read only (Q207).' }] : []));
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    const impact = [{ template_id: 'TPL-CIVIL', kind: 'stream', version_before: 2, version_after: 3, columns_added: body.changes.filter((c) => c.op === 'upsert').map((c) => `${c.task_code} ${c.label ?? ''}`.trim()), columns_removed: [], columns_changed: [], open_batches: 1 }];
    if (!body.dry_run) {
      for (const c of body.changes) {
        const f = st().fields.find((x) => x.task_code === c.task_code && x.field_key === c.field_key);
        if (c.op === 'deactivate') { if (f) f.is_active = false; continue; }
        const v: TemplateTaskField = { id: f?.id ?? uid(`${c.task_code}${c.field_key}`), task_code: c.task_code, field_key: c.field_key, label: c.label ?? c.field_key, field_type: c.field_type ?? 'text',
          master_col: c.master_col ?? null, master_header: null, read_only: c.read_only ?? false, is_active: true, scenarios: c.scenarios ?? null, projection: c.projection ?? null };
        if (f) Object.assign(f, v); else st().fields.push(v);
      }
    }
    return HttpResponse.json({ dry_run: !!body.dry_run, changes: body.changes.length, impact });
  }),

  http.get(`${B}/import-aliases`, ({ request }) => {
    const g = guard(); if (g) return g;
    const k = new URL(request.url).searchParams.get('kind') ?? 'region';
    const kind = (['role', 'site', 'contractor', 'user'].includes(k) ? k : 'region') as keyof State['aliases'];
    return HttpResponse.json({ items: st().aliases[kind], can_edit: isAdmin() });
  }),
  http.put(`${B}/import-aliases`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Action not allowed');
    const b = await request.json() as { kind: keyof State['aliases']; alias: string; label?: string; target?: string | null; status?: 'ambiguous' | 'unmapped'; is_active?: boolean; reason: string };
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required', message: 'A reason is required.' }] });
    const list = st().aliases[b.kind];
    const key = b.alias.trim().toLowerCase();
    const a: ImportAlias = alias(b.kind, b.label ?? b.alias, b.target ?? null, b.target ?? null, b.target ? 'mapped' : b.status ?? 'unmapped');
    a.alias = key;
    a.is_active = b.is_active ?? true;
    const i = list.findIndex((x) => x.alias === key);
    if (i >= 0) list[i] = a; else list.push(a);
    return HttpResponse.json(a);
  }),

];
