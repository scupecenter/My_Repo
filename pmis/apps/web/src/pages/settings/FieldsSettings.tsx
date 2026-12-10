import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Plus, Pencil, Ban, RotateCcw } from 'lucide-react';
import { FIELD_ENTITIES, FIELD_TYPES, useCreateField, useCustomFields, useUpdateField, type CustomField, type CustomFieldInput, type CustomFieldPatch, type CustomFieldType, type CustomListValue, type FieldEntity } from '@/api/customFields';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * Settings > Workflow > Fields (GAP2-10): the admin manages the custom fields of tasks, milestones and gates - the entity types that had no door in the
 * browser (sites have the Master columns, registers the register columns; both are linked, not duplicated). Every write is the audited `admin_save_field`
 * door of contract 0.15.267: a reason, and the step-up the server asks for. A field holding values cannot be re-typed or re-keyed (the server refuses it),
 * so code and type are fixed once created; a field is never deleted, only deactivated.
 */
interface Draft {
  id: string | null;          // null = create
  version: number;
  code: string;
  label_en: string;
  label_ar: string;
  data_type: CustomFieldType;
  required: boolean;
  section: string;
  sort_order: string;
  task_code: string;
  min: string;
  max: string;
  min_length: string;
  max_length: string;
  pattern: string;
  default_value: string;
  list_values: CustomListValue[];
  in_templates: boolean;
  in_exports: boolean;
  in_list_filters: boolean;
}

const blank = (): Draft => ({
  id: null, version: 1, code: '', label_en: '', label_ar: '', data_type: 'text', required: false, section: '', sort_order: '0', task_code: '',
  min: '', max: '', min_length: '', max_length: '', pattern: '', default_value: '', list_values: [], in_templates: false, in_exports: false, in_list_filters: false,
});

const fromField = (f: CustomField): Draft => ({
  id: f.id, version: f.version, code: f.code, label_en: f.label_en ?? '', label_ar: f.label_ar ?? '', data_type: f.data_type, required: f.required ?? false,
  section: f.section ?? '', sort_order: String(f.sort_order ?? 0), task_code: f.task_code ?? '',
  min: f.validation?.min !== undefined ? String(f.validation.min) : '', max: f.validation?.max !== undefined ? String(f.validation.max) : '',
  min_length: f.validation?.min_length !== undefined ? String(f.validation.min_length) : '', max_length: f.validation?.max_length !== undefined ? String(f.validation.max_length) : '',
  pattern: f.validation?.pattern ?? '', default_value: f.default_value === undefined || f.default_value === null ? '' : String(f.default_value),
  list_values: (f.list_values ?? []).map((v) => ({ value: v.value, label_en: v.label_en, label_ar: v.label_ar ?? null, is_active: v.is_active })),
  in_templates: f.in_templates ?? false, in_exports: f.in_exports ?? false, in_list_filters: f.in_list_filters ?? false,
});

/** The validation object of a draft; empty when nothing is set. */
function validationOf(d: Draft): CustomFieldInput['validation'] | undefined {
  const v: NonNullable<CustomFieldInput['validation']> = {};
  if (d.data_type === 'number') {
    if (d.min.trim() !== '') v.min = Number(d.min);
    if (d.max.trim() !== '') v.max = Number(d.max);
  }
  if (d.data_type === 'text') {
    if (d.min_length.trim() !== '') v.min_length = Number(d.min_length);
    if (d.max_length.trim() !== '') v.max_length = Number(d.max_length);
    if (d.pattern.trim() !== '') v.pattern = d.pattern.trim();
  }
  return Object.keys(v).length ? v : undefined;
}

function defaultOf(d: Draft): unknown {
  const s = d.default_value.trim();
  if (s === '') return undefined;
  if (d.data_type === 'number') return Number(s);
  if (d.data_type === 'yes_no') return s === 'true';
  return s;
}

function FieldEditor({ entity, draft, setDraft, busy, error, onClose, onSubmit }: {
  entity: FieldEntity; draft: Draft; setDraft: (d: Draft) => void; busy: boolean; error: string | null; onClose: () => void; onSubmit: (reason: string) => void;
}) {
  const { t } = useTranslation();
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const creating = draft.id === null;
  const withList = draft.data_type === 'list' || draft.data_type === 'multi_list';
  const codeOk = /^[a-z][a-z0-9_]{0,63}$/.test(draft.code.trim());
  const listOk = !withList || (draft.list_values.length > 0 && draft.list_values.every((v) => v.value.trim() !== '' && v.label_en.trim() !== ''));
  const ready = draft.label_en.trim() !== '' && (!creating || (codeOk && listOk));
  const setLv = (i: number, p: Partial<CustomListValue>) => set({ list_values: draft.list_values.map((v, x) => (x === i ? { ...v, ...p } : v)) });
  return (
    <FormDialog inline wide open onClose={onClose} testid="fs-dialog" title={creating ? t('fieldsSettings.add_title') : t('fieldsSettings.edit_title', { code: draft.code })}
      error={error} busy={busy} disabled={!ready} onSubmit={onSubmit}>
      <div className="grid gap-3 sm:grid-cols-2">
        {creating && (
          <div>
            <label className="block text-xs font-semibold text-mute" htmlFor="fs-code">{t('fieldsSettings.code')} *</label>
            <input id="fs-code" data-testid="fs-code" className="input mt-1 w-full" dir="ltr" maxLength={64} value={draft.code} onChange={(e) => set({ code: e.target.value })} aria-invalid={draft.code !== '' && !codeOk || undefined} />
            {draft.code !== '' && !codeOk && <p role="alert" className="mt-1 text-xs text-danger" data-testid="fs-code-error">{t('fieldsSettings.code_error')}</p>}
          </div>
        )}
        <div>
          <label className="block text-xs font-semibold text-mute" htmlFor="fs-label-en">{t('fieldsSettings.label_en')} *</label>
          <input id="fs-label-en" data-testid="fs-label-en" className="input mt-1 w-full" maxLength={120} value={draft.label_en} onChange={(e) => set({ label_en: e.target.value })} />
        </div>
        <div>
          <label className="block text-xs font-semibold text-mute" htmlFor="fs-label-ar">{t('fieldsSettings.label_ar')}</label>
          <input id="fs-label-ar" data-testid="fs-label-ar" className="input mt-1 w-full" maxLength={120} value={draft.label_ar} onChange={(e) => set({ label_ar: e.target.value })} />
        </div>
        {creating && (
          <div>
            <label className="block text-xs font-semibold text-mute" htmlFor="fs-type">{t('fieldsSettings.type')} *</label>
            <select id="fs-type" data-testid="fs-type" className="input mt-1 w-full" value={draft.data_type} onChange={(e) => set({ data_type: e.target.value as CustomFieldType, list_values: [], default_value: '' })}>
              {FIELD_TYPES.map((x) => <option key={x} value={x}>{t(`fieldsSettings.type_${x}`)}</option>)}
            </select>
          </div>
        )}
        {entity === 'task' && (
          <div>
            <label className="block text-xs font-semibold text-mute" htmlFor="fs-task-code">{t('fieldsSettings.task_code')}</label>
            <input id="fs-task-code" data-testid="fs-task-code" className="input mt-1 w-full" dir="ltr" maxLength={80} placeholder={t('fieldsSettings.task_code_all')} value={draft.task_code} onChange={(e) => set({ task_code: e.target.value })} />
          </div>
        )}
        <div>
          <label className="block text-xs font-semibold text-mute" htmlFor="fs-section">{t('fieldsSettings.section')}</label>
          <input id="fs-section" data-testid="fs-section" className="input mt-1 w-full" maxLength={80} value={draft.section} onChange={(e) => set({ section: e.target.value })} />
        </div>
        <div>
          <label className="block text-xs font-semibold text-mute" htmlFor="fs-sort">{t('fieldsSettings.sort_order')}</label>
          <input id="fs-sort" data-testid="fs-sort" type="number" className="input mt-1 w-full" dir="ltr" value={draft.sort_order} onChange={(e) => set({ sort_order: e.target.value })} />
        </div>
        {draft.data_type === 'number' && (
          <>
            <div>
              <label className="block text-xs font-semibold text-mute" htmlFor="fs-min">{t('fieldsSettings.min')}</label>
              <input id="fs-min" data-testid="fs-min" type="number" className="input mt-1 w-full" dir="ltr" value={draft.min} onChange={(e) => set({ min: e.target.value })} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-mute" htmlFor="fs-max">{t('fieldsSettings.max')}</label>
              <input id="fs-max" data-testid="fs-max" type="number" className="input mt-1 w-full" dir="ltr" value={draft.max} onChange={(e) => set({ max: e.target.value })} />
            </div>
          </>
        )}
        {draft.data_type === 'text' && (
          <>
            <div>
              <label className="block text-xs font-semibold text-mute" htmlFor="fs-minlen">{t('fieldsSettings.min_length')}</label>
              <input id="fs-minlen" data-testid="fs-minlen" type="number" min={0} className="input mt-1 w-full" dir="ltr" value={draft.min_length} onChange={(e) => set({ min_length: e.target.value })} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-mute" htmlFor="fs-maxlen">{t('fieldsSettings.max_length')}</label>
              <input id="fs-maxlen" data-testid="fs-maxlen" type="number" min={0} className="input mt-1 w-full" dir="ltr" value={draft.max_length} onChange={(e) => set({ max_length: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-mute" htmlFor="fs-pattern">{t('fieldsSettings.pattern')}</label>
              <input id="fs-pattern" data-testid="fs-pattern" className="input mt-1 w-full" dir="ltr" maxLength={200} value={draft.pattern} onChange={(e) => set({ pattern: e.target.value })} />
            </div>
          </>
        )}
        {(draft.data_type === 'text' || draft.data_type === 'number' || draft.data_type === 'date' || draft.data_type === 'yes_no') && (
          <div>
            <label className="block text-xs font-semibold text-mute" htmlFor="fs-default">{t('fieldsSettings.default_value')}</label>
            {draft.data_type === 'yes_no' ? (
              <select id="fs-default" data-testid="fs-default" className="input mt-1 w-full" value={draft.default_value} onChange={(e) => set({ default_value: e.target.value })}>
                <option value="">-</option><option value="true">{t('common.yes')}</option><option value="false">{t('common.no')}</option>
              </select>
            ) : (
              <input id="fs-default" data-testid="fs-default" type={draft.data_type === 'number' ? 'number' : draft.data_type === 'date' ? 'date' : 'text'} className="input mt-1 w-full" dir="ltr" maxLength={200} value={draft.default_value} onChange={(e) => set({ default_value: e.target.value })} />
            )}
          </div>
        )}
      </div>
      {withList && (
        <fieldset className="space-y-2" data-testid="fs-list-values">
          <legend className="text-xs font-semibold text-mute">{t('fieldsSettings.list_values')} *</legend>
          {draft.list_values.map((v, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2" data-testid={`fs-lv-${i}`}>
              <input className="input w-28" dir="ltr" maxLength={60} placeholder={t('fieldsSettings.lv_value')} data-testid={`fs-lv-${i}-value`} value={v.value} onChange={(e) => setLv(i, { value: e.target.value })} />
              <input className="input w-36" maxLength={120} placeholder={t('fieldsSettings.label_en')} data-testid={`fs-lv-${i}-en`} value={v.label_en} onChange={(e) => setLv(i, { label_en: e.target.value })} />
              <input className="input w-36" maxLength={120} placeholder={t('fieldsSettings.label_ar')} data-testid={`fs-lv-${i}-ar`} value={v.label_ar ?? ''} onChange={(e) => setLv(i, { label_ar: e.target.value || null })} />
              <label className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid={`fs-lv-${i}-active`} checked={v.is_active} onChange={(e) => setLv(i, { is_active: e.target.checked })} />{t('fieldsSettings.lv_active')}</label>
              <button type="button" className="btn btn-ghost" data-testid={`fs-lv-del-${i}`} onClick={() => set({ list_values: draft.list_values.filter((_, x) => x !== i) })}>{t('fieldsSettings.lv_remove')}</button>
            </div>
          ))}
          <button type="button" className="btn" data-testid="fs-lv-add" onClick={() => set({ list_values: [...draft.list_values, { value: '', label_en: '', label_ar: null, is_active: true }] })}>{t('fieldsSettings.lv_add')}</button>
        </fieldset>
      )}
      <fieldset className="flex flex-wrap gap-4" data-testid="fs-flags">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="fs-required" checked={draft.required} onChange={(e) => set({ required: e.target.checked })} />{t('fieldsSettings.required')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="fs-flag-templates" checked={draft.in_templates} onChange={(e) => set({ in_templates: e.target.checked })} />{t('fieldsSettings.in_templates')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="fs-flag-exports" checked={draft.in_exports} onChange={(e) => set({ in_exports: e.target.checked })} />{t('fieldsSettings.in_exports')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="fs-flag-filters" checked={draft.in_list_filters} onChange={(e) => set({ in_list_filters: e.target.checked })} />{t('fieldsSettings.in_list_filters')}</label>
      </fieldset>
    </FormDialog>
  );
}

export function FieldsSettings() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const toast = useToast();
  const [entity, setEntity] = useState<FieldEntity>('task');
  const [taskFilter, setTaskFilter] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [toggle, setToggle] = useState<CustomField | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [toggleErr, setToggleErr] = useState<string | null>(null);

  const fields = useCustomFields(entity, { taskCode: entity === 'task' && taskFilter.trim() ? taskFilter.trim() : undefined, includeInactive: showInactive });
  const create = useCreateField(entity);
  const update = useUpdateField(entity);

  const rows = useMemo(() => fields.data ?? [], [fields.data]);
  const name = (f: CustomField) => (ar && f.label_ar) || f.label_en;

  const openAdd = () => { setErr(null); setDraft(blank()); };
  const openEdit = (f: CustomField) => { setErr(null); setDraft(fromField(f)); };

  const submit = (reason: string) => {
    if (!draft) return;
    setErr(null);
    const common = {
      label_en: draft.label_en.trim(),
      label_ar: draft.label_ar.trim() || null,
      required: draft.required,
      section: draft.section.trim() || null,
      sort_order: Number(draft.sort_order) || 0,
      ...(validationOf(draft) ? { validation: validationOf(draft) } : {}),
      ...(defaultOf(draft) !== undefined ? { default_value: defaultOf(draft) } : {}),
      ...(draft.data_type === 'list' || draft.data_type === 'multi_list' ? { list_values: draft.list_values } : {}),
      in_templates: draft.in_templates,
      in_exports: draft.in_exports,
      in_list_filters: draft.in_list_filters,
      reason,
    };
    if (draft.id === null) {
      const body: CustomFieldInput = {
        ...common,
        entity_type: entity,
        code: draft.code.trim(),
        data_type: draft.data_type,
        ...(entity === 'task' && draft.task_code.trim() ? { task_code: draft.task_code.trim() } : {}),
      };
      create.mutate(body, { onSuccess: () => { toast(t('fieldsSettings.saved')); setDraft(null); }, onError: (e) => setErr(errText(e, t)) });
    } else {
      const patch: CustomFieldPatch = { ...common };
      update.mutate({ id: draft.id, version: draft.version, patch }, { onSuccess: () => { toast(t('fieldsSettings.saved')); setDraft(null); }, onError: (e) => setErr(errText(e, t)) });
    }
  };

  const submitToggle = (reason: string) => {
    if (!toggle) return;
    setToggleErr(null);
    update.mutate({ id: toggle.id, version: toggle.version, patch: { is_active: !toggle.is_active, reason } }, {
      onSuccess: () => { toast(t(toggle.is_active ? 'fieldsSettings.deactivated' : 'fieldsSettings.reactivated')); setToggle(null); },
      onError: (e) => setToggleErr(errText(e, t)),
    });
  };

  return (
    <div data-testid="fields-settings">
      <h2 className="mb-1 text-xl font-bold">{t('fieldsSettings.title')}</h2>
      <p className="mb-1 text-sm text-mute">{t('fieldsSettings.hint')}</p>
      <p className="mb-3 text-sm text-mute" data-testid="fs-doors-note">
        {t('fieldsSettings.doors_note')}{' '}
        <Link to="/admin/settings/workflow/columns" className="text-accentText underline" data-testid="fs-site-link">{t('fieldsSettings.site_link')}</Link>
        {' · '}
        <Link to="/admin/settings/registers/columns" className="text-accentText underline" data-testid="fs-registers-link">{t('fieldsSettings.registers_link')}</Link>
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {FIELD_ENTITIES.map((e) => (
          <button key={e} type="button" className={`btn ${entity === e ? 'btn-accent' : ''}`} data-testid={`fs-entity-${e}`}
            onClick={() => { setEntity(e); setDraft(null); setToggle(null); }}>
            {t(`fieldsSettings.entity_${e}`)}
          </button>
        ))}
        {entity === 'task' && (
          <input className="input w-40" dir="ltr" maxLength={80} placeholder={t('fieldsSettings.task_code')} aria-label={t('fieldsSettings.task_code')}
            data-testid="fs-task-filter" value={taskFilter} onChange={(e) => setTaskFilter(e.target.value)} />
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="fs-show-inactive" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          {t('fieldsSettings.show_inactive')}
        </label>
        <span className="grow" />
        <button type="button" className="btn btn-accent gap-1" data-testid="fs-add" onClick={openAdd}><Plus size={14} aria-hidden />{t('fieldsSettings.add')}</button>
      </div>
      {fields.isError && <p role="alert" className="text-sm text-danger" data-testid="fs-error">{t('errors.forbidden')}</p>}
      {fields.data && rows.length === 0 && <p className="card p-4 text-sm text-mute" data-testid="fs-empty">{t('fieldsSettings.empty')}</p>}
      {rows.length > 0 && (
        <div className="card overflow-auto">
          <table className="w-full text-sm" aria-label={t('fieldsSettings.title')}>
            <thead>
              <tr className="text-start text-mute">
                <th className="p-2 text-start">{t('fieldsSettings.code')}</th>
                <th className="p-2 text-start">{t('fieldsSettings.label')}</th>
                <th className="p-2 text-start">{t('fieldsSettings.type')}</th>
                <th className="p-2 text-start">{t('fieldsSettings.flags')}</th>
                <th className="p-2 text-start">{t('fieldsSettings.status')}</th>
                <th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id} className="border-t border-line" data-testid={`fs-row-${f.code}`}>
                  <td className="p-2 font-mono" dir="ltr">{f.code}{f.task_code ? <span className="text-mute"> @{f.task_code}</span> : null}</td>
                  <td className="p-2">{name(f)}{f.required ? <span className="text-danger"> *</span> : null}</td>
                  <td className="p-2">{t(`fieldsSettings.type_${f.data_type}`)}</td>
                  <td className="p-2">
                    {f.in_templates && <span className="chip me-1" data-testid={`fs-flag-tpl-${f.code}`}>{t('fieldsSettings.flag_tpl')}</span>}
                    {f.in_exports && <span className="chip me-1">{t('fieldsSettings.flag_exp')}</span>}
                    {f.in_list_filters && <span className="chip me-1">{t('fieldsSettings.flag_filter')}</span>}
                  </td>
                  <td className="p-2">{f.is_active ? t('fieldsSettings.active') : <span className="text-mute" data-testid={`fs-inactive-${f.code}`}>{t('fieldsSettings.inactive')}</span>}</td>
                  <td className="p-2 text-end">
                    <div className="flex justify-end gap-1">
                      <button type="button" className="btn btn-ghost" title={t('fieldsSettings.edit')} data-testid={`fs-edit-${f.code}`} onClick={() => openEdit(f)}><Pencil size={14} aria-hidden /></button>
                      {f.is_active ? (
                        <button type="button" className="btn btn-ghost" title={t('fieldsSettings.deactivate')} data-testid={`fs-deactivate-${f.code}`} onClick={() => { setToggleErr(null); setToggle(f); }}><Ban size={14} aria-hidden /></button>
                      ) : (
                        <button type="button" className="btn btn-ghost" title={t('fieldsSettings.reactivate')} data-testid={`fs-reactivate-${f.code}`} onClick={() => { setToggleErr(null); setToggle(f); }}><RotateCcw size={14} aria-hidden /></button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft && <FieldEditor entity={entity} draft={draft} setDraft={setDraft} busy={create.isPending || update.isPending} error={err} onClose={() => setDraft(null)} onSubmit={submit} />}
      <FormDialog inline open={toggle !== null} onClose={() => setToggle(null)} testid="fs-toggle-dialog" danger={toggle?.is_active === true}
        title={toggle ? t(toggle.is_active ? 'fieldsSettings.deactivate_title' : 'fieldsSettings.reactivate_title', { code: toggle.code }) : ''}
        description={toggle?.is_active ? t('fieldsSettings.deactivate_hint') : undefined}
        error={toggleErr} busy={update.isPending} onSubmit={submitToggle} />
    </div>
  );
}
