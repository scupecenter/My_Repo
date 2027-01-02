import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFieldForms, useSetFieldForms } from '@/api/fieldForms';
import type { FieldFormField, FieldFormKind } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

const CODE = /^[a-z0-9_]{2,30}$/;
const TYPES = ['text', 'longtext', 'number', 'yesno', 'choice', 'check'] as const;
const QC_DEFAULT = { enabled: true, independent_approver: true, require_task: false, require_work_order: false, require_acceptance: false, decision_sla_days: 3, sample_rate_pct: 100, min_pass_rate_pct: 0, max_critical_failed: 0, ai_draft_enabled: false, notify_on_submit: true, notify_on_decision: true };
const qcPointOk = (x: FieldFormField): boolean => !x.qc
  || ((x.qc.on_fail !== 'snag' && x.qc.on_fail !== 'snag_ncr') || (/^[A-Z][A-Z0-9_]{1,30}$/.test(x.qc.snag_type_code ?? '') && !!x.qc.snag_scope))
  && ((x.qc.on_fail !== 'ncr' && x.qc.on_fail !== 'snag_ncr') || (!!x.qc.ncr_stage && Number.isInteger(x.qc.ncr_target_days) && (x.qc.ncr_target_days ?? -1) >= 0 && (x.qc.ncr_target_days ?? 366) <= 365));
const cleanQc = (x: FieldFormField) => x.qc && { ...x.qc,
  ...((x.qc.on_fail === 'snag' || x.qc.on_fail === 'snag_ncr')
    ? { snag_type_code: (x.qc.snag_type_code ?? '').trim().toUpperCase(), snag_scope: x.qc.snag_scope ?? 'CW' as const }
    : { snag_type_code: undefined, snag_scope: undefined }),
  ...((x.qc.on_fail === 'ncr' || x.qc.on_fail === 'snag_ncr')
    ? { ncr_stage: x.qc.ncr_stage ?? 'CW QC' as const, ncr_target_days: x.qc.ncr_target_days ?? 14 }
    : { ncr_stage: undefined, ncr_target_days: undefined }) };
const clean = (forms: FieldFormKind[]): FieldFormKind[] => forms.map((f) => ({
  // No control point left: keep the quality settings but switch them off,
  // so deleting the last point can always be saved (the server normalises
  // the same way) instead of trapping the editor on qc_no_control_points.
  ...f, quality: f.fields.some((x) => x.qc) ? (f.quality ?? QC_DEFAULT) : (f.quality ? { ...f.quality, enabled: false } : undefined),
  name_en: f.name_en.trim(), name_ar: f.name_ar.trim(),
  fields: f.fields.map((x) => ({ ...x, label_en: x.label_en.trim(), label_ar: x.label_ar.trim(), options: x.type === 'choice' ? x.options.map((o) => o.trim()) : [], ...(x.qc ? { photo: 'required' as const, required: x.qc.optional ? false : true, qc: cleanQc(x) } : x.type === 'check' && x.photo && x.photo !== 'none' ? { photo: x.photo, qc: undefined } : { photo: undefined, qc: undefined }) })),
}));

/**
 * Settings > Screens > Field forms (migration 1496, contract 0.15.1496): the kinds of form a site team fills in Field mode, with or without a connection: the fields
 * of each kind and whether it is signed on the screen. A System Admin or a delegate of settings edit for all regions saves it with a reason and a step-up (audited).
 */
export function FieldFormsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useFieldForms(), set = useSetFieldForms();
  const [draft, setDraft] = useState<FieldFormKind[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="ffset-loading" />;
  const cur = q.data;
  const forms = draft ?? cur.forms;
  // A stored form with quality on but no point (the old trap) is dirty on
  // open, so Save is available at once to persist it switched off.
  const dirty = JSON.stringify(clean(forms)) !== JSON.stringify(clean(cur.forms))
    || cur.forms.some((f) => f.quality?.enabled && !f.fields.some((x) => x.qc));
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  const codes = forms.map((f) => f.code.trim());
  const ok = new Set(codes).size === codes.length && forms.every((f) => CODE.test(f.code.trim()) && f.name_en.trim()
    && new Set(f.fields.map((x) => x.key.trim())).size === f.fields.length
    && f.fields.every((x) => CODE.test(x.key.trim()) && x.label_en.trim() && qcPointOk(x) && (x.type !== 'choice' || (x.options.length >= 2 && x.options.every((o) => o.trim())))));
  const setForm = (i: number, p: Partial<FieldFormKind>) => setDraft(forms.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const setField = (i: number, k: number, p: Partial<FieldFormField>) => setForm(i, { fields: forms[i]!.fields.map((x, j) => (j === k ? { ...x, ...p } : x)) });
  const save = (reason: string) => set.mutate({ version: cur.version, forms: clean(forms), reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } });
  return (
    <section className="card space-y-4 p-4" data-testid="page-fieldforms-settings">
      <div>
        <h2 className="font-bold">{t('ffset.title')}</h2>
        <p className="text-sm text-mute">{t('ffset.note')}</p>
      </div>
      <div className="space-y-3">
        {forms.map((f, i) => (
          <div key={i} className="space-y-2 rounded-md border border-line p-3" data-testid={`ffset-form-${i}`}>
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
              <input className="input" dir="ltr" maxLength={30} placeholder={t('ffset.code')} aria-label={t('ffset.code')} data-testid={`ffset-form-${i}-code`} disabled={ro} value={f.code} onChange={(e) => setForm(i, { code: e.target.value })} />
              <input className="input" dir="ltr" maxLength={80} placeholder={t('ffset.name_en')} aria-label={t('ffset.name_en')} data-testid={`ffset-form-${i}-en`} disabled={ro} value={f.name_en} onChange={(e) => setForm(i, { name_en: e.target.value })} />
              <input className="input" dir="rtl" maxLength={80} placeholder={t('ffset.name_ar')} aria-label={t('ffset.name_ar')} data-testid={`ffset-form-${i}-ar`} disabled={ro} value={f.name_ar} onChange={(e) => setForm(i, { name_ar: e.target.value })} />
              <button type="button" className="btn btn-danger" disabled={ro} aria-label={t('ffset.remove_form')} data-testid={`ffset-form-${i}-remove`} onClick={() => setDraft(forms.filter((_, j) => j !== i))}><Trash2 size={15} aria-hidden /></button>
            </div>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2" title={t('ffset.enabled_tip')}><input type="checkbox" data-testid={`ffset-form-${i}-enabled`} disabled={ro} checked={f.enabled} onChange={(e) => setForm(i, { enabled: e.target.checked })} />{t('ffset.enabled')}</label>
              <label className="flex items-center gap-2" title={t('ffset.signature_tip')}><input type="checkbox" data-testid={`ffset-form-${i}-signature`} disabled={ro} checked={f.signature} onChange={(e) => setForm(i, { signature: e.target.checked })} />{t('ffset.signature')}</label>
            </div>
            {(f.quality || f.fields.some((x) => x.qc)) && (
              <div className="flex flex-wrap items-center gap-3 text-xs" data-testid={`ffset-form-${i}-qc-settings`}>
                <span className="font-semibold">{t('ffset.qc_settings')}</span>
                {!f.fields.some((x) => x.qc) && <span className="text-mute" data-testid={`ffset-form-${i}-qc-no-points`}>{t('ffset.qc_no_points')}</span>}
                {(['enabled', 'independent_approver', 'require_task', 'require_work_order', 'require_acceptance', 'ai_draft_enabled', 'notify_on_submit', 'notify_on_decision'] as const).map((key) => (
                  <label key={key} className="flex items-center gap-1">
                    <input type="checkbox" data-testid={`ffset-form-${i}-qc-${key}`}
                      disabled={ro || (key === 'enabled' && !f.fields.some((x) => x.qc))}
                      checked={(f.quality ?? QC_DEFAULT)[key] ?? QC_DEFAULT[key]}
                      onChange={(e) => setForm(i, { quality: { ...(f.quality ?? QC_DEFAULT), [key]: e.target.checked } })} />
                    {t(`ffset.qc_${key}`)}
                  </label>
                ))}
                {(['sample_rate_pct', 'min_pass_rate_pct', 'max_critical_failed', 'decision_sla_days'] as const).map((key) => (
                  <label key={key} className="flex items-center gap-1">{t(`ffset.qc_${key}`)}
                    <input className="input w-20" type="number" min={0} max={key === 'decision_sla_days' ? 365 : 100}
                      data-testid={`ffset-form-${i}-qc-${key}`} disabled={ro}
                      value={(f.quality ?? QC_DEFAULT)[key] ?? QC_DEFAULT[key]}
                      onChange={(e) => setForm(i, { quality: { ...(f.quality ?? QC_DEFAULT), [key]: Number(e.target.value) } })} />
                  </label>
                ))}
              </div>
            )}
            <div className="space-y-2">
              {f.fields.map((x, k) => (
                <div key={k} className="space-y-1 rounded-md bg-card2 p-2" data-testid={`ffset-field-${i}-${k}`}>
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_8rem_auto_auto]">
                    <input className="input" dir="ltr" maxLength={30} placeholder={t('ffset.key')} aria-label={t('ffset.key')} data-testid={`ffset-field-${i}-${k}-key`} disabled={ro} value={x.key} onChange={(e) => setField(i, k, { key: e.target.value })} />
                    <input className="input" dir="ltr" maxLength={80} placeholder={t('ffset.name_en')} aria-label={t('ffset.label_en')} data-testid={`ffset-field-${i}-${k}-en`} disabled={ro} value={x.label_en} onChange={(e) => setField(i, k, { label_en: e.target.value })} />
                    <input className="input" dir="rtl" maxLength={80} placeholder={t('ffset.name_ar')} aria-label={t('ffset.label_ar')} data-testid={`ffset-field-${i}-${k}-ar`} disabled={ro} value={x.label_ar} onChange={(e) => setField(i, k, { label_ar: e.target.value })} />
                    <Select className="input" aria-label={t('ffset.type')} data-testid={`ffset-field-${i}-${k}-type`} disabled={ro} value={x.type} onChange={(e) => setField(i, k, { type: e.target.value as FieldFormField['type'], options: e.target.value === 'choice' ? x.options : [] })}>
                      {TYPES.map((ty) => <option key={ty} value={ty}>{t(`ffset.type_${ty}`)}</option>)}
                    </Select>
                    <label className="flex items-center gap-1 text-xs"><input type="checkbox" data-testid={`ffset-field-${i}-${k}-required`} disabled={ro} checked={x.required} onChange={(e) => setField(i, k, { required: e.target.checked })} />{t('ffset.required')}</label>
                    <button type="button" className="btn btn-danger" disabled={ro} aria-label={t('ffset.remove_field')} data-testid={`ffset-field-${i}-${k}-remove`} onClick={() => setForm(i, { fields: f.fields.filter((_, j) => j !== k) })}><Trash2 size={15} aria-hidden /></button>
                  </div>
                  {x.type === 'check' && (
                    <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-xs">{t('ffset.qc_kind')}
                      <Select className="input" aria-label={t('ffset.qc_kind')} data-testid={`ffset-field-${i}-${k}-qc`} disabled={ro} value={x.qc?.kind ?? 'none'}
                        onChange={(e) => setField(i, k, e.target.value === 'none' ? { qc: undefined } : { required: !(x.qc?.optional), photo: 'required', qc: { kind: e.target.value as 'kcp' | 'smart_qc', severity: x.qc?.severity ?? 'major', on_fail: x.qc?.on_fail ?? 'snag_ncr', blocking: x.qc?.blocking ?? true, optional: x.qc?.optional ?? false, measurement: x.qc?.measurement ?? null, comment_required_on_fail: x.qc?.comment_required_on_fail ?? true, snag_type_code: x.qc?.snag_type_code ?? '', snag_scope: x.qc?.snag_scope ?? 'CW', ncr_stage: x.qc?.ncr_stage ?? 'CW QC', ncr_target_days: x.qc?.ncr_target_days ?? 14 } })}>
                        <option value="none">{t('ffset.qc_none')}</option><option value="kcp">{t('ffset.qc_kcp')}</option><option value="smart_qc">{t('ffset.qc_smart_qc')}</option>
                      </Select>
                    </label>
                    {x.qc && (<>
                      <label className="flex items-center gap-2 text-xs">{t('ffset.qc_severity')}
                        <Select className="input" aria-label={t('ffset.qc_severity')} data-testid={`ffset-field-${i}-${k}-qc-severity`} disabled={ro} value={x.qc.severity}
                          onChange={(e) => setField(i, k, { qc: { ...x.qc!, severity: e.target.value as 'critical' | 'major' | 'minor' } })}>
                          {(['critical', 'major', 'minor'] as const).map((m) => <option key={m} value={m}>{m}</option>)}
                        </Select>
                      </label>
                      <label className="flex items-center gap-2 text-xs">{t('ffset.qc_on_fail')}
                        <Select className="input" aria-label={t('ffset.qc_on_fail')} data-testid={`ffset-field-${i}-${k}-qc-onfail`} disabled={ro} value={x.qc.on_fail}
                          onChange={(e) => setField(i, k, { qc: { ...x.qc!, on_fail: e.target.value as 'none' | 'snag' | 'ncr' | 'snag_ncr' } })}>
                          {(['snag_ncr', 'snag', 'ncr', 'none'] as const).map((m) => <option key={m} value={m}>{m}</option>)}
                        </Select>
                      </label>
                      <label className="flex items-center gap-1 text-xs"><input type="checkbox" data-testid={`ffset-field-${i}-${k}-qc-blocking`} disabled={ro} checked={x.qc.blocking} onChange={(e) => setField(i, k, { qc: { ...x.qc!, blocking: e.target.checked } })} />{t('ffset.qc_blocking')}</label>
                      {(x.qc.on_fail === 'snag' || x.qc.on_fail === 'snag_ncr') && (<>
                        <label className="flex items-center gap-2 text-xs" title={t('ffset.qc_snag_type_tip')}>{t('ffset.qc_snag_type')}
                          <input className="input" dir="ltr" maxLength={31} placeholder="SNAG_TYPE" aria-label={t('ffset.qc_snag_type')} data-testid={`ffset-field-${i}-${k}-qc-snag-type`} disabled={ro} value={x.qc.snag_type_code ?? ''}
                            onChange={(e) => setField(i, k, { qc: { ...x.qc!, snag_type_code: e.target.value.toUpperCase() } })} />
                        </label>
                        <label className="flex items-center gap-2 text-xs">{t('ffset.qc_snag_scope')}
                          <Select className="input" aria-label={t('ffset.qc_snag_scope')} data-testid={`ffset-field-${i}-${k}-qc-snag-scope`} disabled={ro} value={x.qc.snag_scope ?? 'CW'}
                            onChange={(e) => setField(i, k, { qc: { ...x.qc!, snag_scope: e.target.value as 'CW' | 'TE' } })}>
                            <option value="CW">CW</option><option value="TE">TE</option>
                          </Select>
                        </label>
                      </>)}
                      {(x.qc.on_fail === 'ncr' || x.qc.on_fail === 'snag_ncr') && (<>
                        <label className="flex items-center gap-2 text-xs">{t('ffset.qc_ncr_stage')}
                          <Select className="input" aria-label={t('ffset.qc_ncr_stage')} data-testid={`ffset-field-${i}-${k}-qc-ncr-stage`} disabled={ro} value={x.qc.ncr_stage ?? 'CW QC'}
                            onChange={(e) => setField(i, k, { qc: { ...x.qc!, ncr_stage: e.target.value as NonNullable<FieldFormField['qc']>['ncr_stage'] } })}>
                            {(['CW QC', 'TE QC', 'CW PAC', 'CW FAC', 'TE PAC', 'TE FAC'] as const).map((m) => <option key={m} value={m}>{m}</option>)}
                          </Select>
                        </label>
                        <label className="flex items-center gap-2 text-xs">{t('ffset.qc_ncr_target_days')}
                          <input className="input" type="number" min={0} max={365} aria-label={t('ffset.qc_ncr_target_days')} data-testid={`ffset-field-${i}-${k}-qc-ncr-days`} disabled={ro} value={x.qc.ncr_target_days ?? 14}
                            onChange={(e) => setField(i, k, { qc: { ...x.qc!, ncr_target_days: Number(e.target.value) } })} />
                        </label>
                      </>)}
                      <label className="flex items-center gap-1 text-xs"><input type="checkbox" data-testid={`ffset-field-${i}-${k}-qc-optional`} disabled={ro || x.qc.severity === 'critical'} checked={!!x.qc.optional} onChange={(e) => setField(i, k, { required: !e.target.checked, qc: { ...x.qc!, optional: e.target.checked } })} />{t('ffset.qc_optional')}</label>
                      <label className="flex items-center gap-1 text-xs"><input type="checkbox" data-testid={`ffset-field-${i}-${k}-qc-comment`} disabled={ro} checked={x.qc.comment_required_on_fail !== false} onChange={(e) => setField(i, k, { qc: { ...x.qc!, comment_required_on_fail: e.target.checked } })} />{t('ffset.qc_comment_on_fail')}</label>
                      <label className="flex items-center gap-1 text-xs"><input type="checkbox" data-testid={`ffset-field-${i}-${k}-qc-measurement`} disabled={ro} checked={!!x.qc.measurement} onChange={(e) => setField(i, k, { qc: { ...x.qc!, measurement: e.target.checked ? (x.qc!.measurement ?? { unit: '', min: null, max: null, required: true }) : null } })} />{t('ffset.qc_measurement')}</label>
                      {x.qc.measurement && (<>
                        <input className="input w-20" maxLength={20} placeholder={t('ffset.qc_unit')} aria-label={t('ffset.qc_unit')} data-testid={`ffset-field-${i}-${k}-qc-unit`} disabled={ro} value={x.qc.measurement.unit} onChange={(e) => setField(i, k, { qc: { ...x.qc!, measurement: { ...x.qc!.measurement!, unit: e.target.value } } })} />
                        <input className="input w-24" type="number" placeholder={t('ffset.qc_min')} aria-label={t('ffset.qc_min')} data-testid={`ffset-field-${i}-${k}-qc-min`} disabled={ro} value={x.qc.measurement.min ?? ''} onChange={(e) => setField(i, k, { qc: { ...x.qc!, measurement: { ...x.qc!.measurement!, min: e.target.value === '' ? null : Number(e.target.value) } } })} />
                        <input className="input w-24" type="number" placeholder={t('ffset.qc_max')} aria-label={t('ffset.qc_max')} data-testid={`ffset-field-${i}-${k}-qc-max`} disabled={ro} value={x.qc.measurement.max ?? ''} onChange={(e) => setField(i, k, { qc: { ...x.qc!, measurement: { ...x.qc!.measurement!, max: e.target.value === '' ? null : Number(e.target.value) } } })} />
                      </>)}
                    </>)}
                    <label className="flex items-center gap-2 text-xs" title={t('ffset.photo_tip')}>{t('ffset.photo')}
                      <Select className="input" aria-label={t('ffset.photo')} data-testid={`ffset-field-${i}-${k}-photo`} disabled={ro} value={x.photo ?? 'none'} onChange={(e) => setField(i, k, { photo: e.target.value as 'none' | 'optional' | 'required' })}>
                        {(['none', 'optional', 'required'] as const).map((m) => <option key={m} value={m}>{t(`ffset.photo_${m}`)}</option>)}
                      </Select>
                    </label>
                    </div>
                  )}
                  {x.type === 'choice' && (
                    <input className="input w-full" dir={ar ? 'rtl' : 'ltr'} placeholder={t('ffset.options_hint')} aria-label={t('ffset.options')} data-testid={`ffset-field-${i}-${k}-options`} disabled={ro}
                      defaultValue={x.options.join(', ')} onBlur={(e) => setField(i, k, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) })} />
                  )}
                </div>
              ))}
            </div>
            <button type="button" className="btn gap-1" data-testid={`ffset-form-${i}-field-add`} disabled={ro || f.fields.length >= 30}
              onClick={() => setForm(i, { fields: [...f.fields, { key: '', label_en: '', label_ar: '', type: 'text', required: false, options: [] }] })}><Plus size={15} aria-hidden />{t('ffset.add_field')}</button>
          </div>
        ))}
      </div>
      <button type="button" className="btn gap-1" data-testid="ffset-form-add" disabled={ro || forms.length >= 20}
        onClick={() => setDraft([...forms, { code: '', name_en: '', name_ar: '', enabled: true, signature: false, fields: [] }])}><Plus size={15} aria-hidden />{t('ffset.add_form')}</button>
      <p className="text-xs text-mute" data-testid="ffset-updated">
        {cur.updated_by && cur.updated_at ? t('ffset.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('ffset.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="ffset-readonly">{t('ffset.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="ffset-save" disabled={!dirty || !ok} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, forms: clean(forms), reason }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ffset-dialog" title={t('ffset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} onSubmit={save}>
          <p className="text-sm text-mute" data-testid="ffset-confirm">{t('ffset.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
