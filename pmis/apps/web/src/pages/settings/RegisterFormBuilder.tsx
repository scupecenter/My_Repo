import { Plus, Smartphone, Monitor, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterColumns, useSaveRegisterForm } from '@/api/registerColumns';
import { useRegisterDefs } from '@/api/registers';
import type { FormCondition, RegisterColumn, RegisterFormRule } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { matches, OPS, takesValue } from '@/lib/formRules';

type Draft = { help_en: string; help_ar: string; form_width: '' | 'full' | 'half'; show_when: FormCondition[]; required_when: FormCondition[] };
const draftOf = (c: RegisterColumn): Draft => ({ help_en: c.help_en ?? '', help_ar: c.help_ar ?? '', form_width: (c.form_width as Draft['form_width']) ?? '', show_when: c.show_when ?? [], required_when: c.required_when ?? [] });
const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);
const label = (c: RegisterColumn, lang: string) => (lang === 'ar' && c.label_ar) || c.label_en;

/** A value typed in the editor, as the condition stores it: yes/no becomes a boolean, `in` a list. */
function valueOf(op: FormCondition['op'], text: string, yesNo: boolean): FormCondition['value'] {
  if (!takesValue(op)) return undefined;
  if (op === 'in') return text.split(',').map((x) => x.trim()).filter(Boolean);
  return yesNo ? text === 'true' : text;
}
const textOf = (v: FormCondition['value']): string => (Array.isArray(v) ? v.join(', ') : v === undefined || v === null ? '' : String(v));

function CondEditor({ kind, value, onChange, fields, self, options, disabled }: {
  kind: 'show' | 'required'; value: FormCondition[]; onChange: (v: FormCondition[]) => void; fields: RegisterColumn[]; self: string; options: Record<string, string[]>; disabled?: boolean;
}) {
  const { t } = useTranslation();
  const lang = useTranslation().i18n.language;
  const others = fields.filter((f) => f.code !== self && f.is_active);
  const set = (i: number, c: FormCondition) => onChange(value.map((x, j) => (j === i ? c : x)));
  return (
    <div className="space-y-2" data-testid={`regform-${kind}`}>
      {value.length === 0 && <p className="text-sm text-mute" data-testid={`regform-${kind}-none`}>{t(kind === 'show' ? 'regform.show_none' : 'regform.required_none')}</p>}
      {value.map((c, i) => {
        const ref = others.find((f) => f.code === c.field);
        const yesNo = ref?.type === 'yes_no';
        const opts = options[c.field];
        return (
          <div key={i} className="flex flex-wrap items-center gap-2" data-testid={`regform-${kind}-row-${i}`}>
            <select className="input min-h-11 min-w-0 flex-1" aria-label={t('regform.cond_field')} data-testid={`regform-${kind}-field-${i}`} value={c.field} disabled={disabled}
              onChange={(e) => set(i, { field: e.target.value, op: c.op, value: valueOf(c.op, '', others.find((f) => f.code === e.target.value)?.type === 'yes_no') })}>
              {others.map((f) => <option key={f.code} value={f.code}>{label(f, lang)}</option>)}
            </select>
            <select className="input min-h-11" aria-label={t('regform.cond_op')} data-testid={`regform-${kind}-op-${i}`} value={c.op} disabled={disabled}
              onChange={(e) => { const op = e.target.value as FormCondition['op']; set(i, { field: c.field, op, value: valueOf(op, textOf(c.value), yesNo) }); }}>
              {OPS.map((o) => <option key={o} value={o}>{t(`regform.op_${o}`)}</option>)}
            </select>
            {takesValue(c.op) && (yesNo && c.op !== 'in'
              ? <select className="input min-h-11" aria-label={t('regform.cond_value')} data-testid={`regform-${kind}-value-${i}`} value={String(c.value ?? '')} disabled={disabled}
                  onChange={(e) => set(i, { ...c, value: e.target.value === 'true' })}><option value="">—</option><option value="true">{t('common.yes')}</option><option value="false">{t('common.no')}</option></select>
              : opts && c.op !== 'in'
              ? <select className="input min-h-11" aria-label={t('regform.cond_value')} data-testid={`regform-${kind}-value-${i}`} value={textOf(c.value)} disabled={disabled}
                  onChange={(e) => set(i, { ...c, value: e.target.value })}><option value="">—</option>{opts.map((o) => <option key={o} value={o}>{o}</option>)}</select>
              : <input className="input min-h-11 min-w-0 flex-1" aria-label={t('regform.cond_value')} placeholder={c.op === 'in' ? t('regform.in_hint') : ''} data-testid={`regform-${kind}-value-${i}`} value={textOf(c.value)} disabled={disabled}
                  onChange={(e) => set(i, { ...c, value: valueOf(c.op, e.target.value, false) })} />)}
            <button type="button" className="btn btn-ghost min-h-11" aria-label={t('regform.cond_remove')} data-testid={`regform-${kind}-del-${i}`} disabled={disabled} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
          </div>
        );
      })}
      {value.length < 5 && others.length > 0 && (
        <button type="button" className="btn min-h-11" data-testid={`regform-${kind}-add`} disabled={disabled} onClick={() => onChange([...value, { field: others[0]!.code, op: 'filled' }])}><Plus size={14} />{t('regform.cond_add')}</button>
      )}
    </div>
  );
}

/** Settings > Register columns > Form (FT2-10): design the form of a register on its own columns: help line, width, show when, required when, with a live preview. */
export function RegisterFormBuilder({ register }: { register: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const toast = useToast();
  const scr = useRegisterColumns(register);
  const defs = useRegisterDefs();
  const save = useSaveRegisterForm(register);
  const fields = useMemo(() => (scr.data?.fields ?? []).filter((f) => f.is_active), [scr.data]);
  const [edits, setEdits] = useState<Record<string, Draft>>({});
  const [sel, setSel] = useState<string | null>(null);
  const [phone, setPhone] = useState(false);
  const [sample, setSample] = useState<Record<string, unknown>>({});
  const [dlg, setDlg] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const options = useMemo(() => {
    const d = defs.data?.find((x) => x.register_key === register);
    const out: Record<string, string[]> = {};
    for (const f of d?.fields ?? []) if (f.options?.length) out[f.code] = f.options.map((o) => o.value);
    return out;
  }, [defs.data, register]);
  const cur = (c: RegisterColumn): Draft => edits[c.code] ?? draftOf(c);
  const changed = fields.filter((c) => edits[c.code] && !same(edits[c.code]!, draftOf(c)));
  const selected = fields.find((c) => c.code === sel) ?? null;
  const patch = (c: RegisterColumn, p: Partial<Draft>) => setEdits((e) => ({ ...e, [c.code]: { ...cur(c), ...p } }));
  const bad = (c: RegisterColumn): string | null => {
    const d = cur(c);
    for (const k of ['show_when', 'required_when'] as const) for (const x of d[k]) {
      if (x.field === c.code) return 'regform.err_self';
      if (takesValue(x.op) && (x.value === undefined || x.value === '' || (Array.isArray(x.value) && x.value.length === 0))) return 'regform.err_value';
    }
    if (d.show_when.length > 0 && (c.required || c.derived)) return 'regform.err_required_hidden';
    return null;
  };
  const problem = changed.map(bad).find(Boolean) ?? null;
  const ruleOf = (c: RegisterColumn): RegisterFormRule => {
    const d = cur(c);
    return { help_en: d.help_en.trim() || null, help_ar: d.help_ar.trim() || null, form_width: d.form_width || null, show_when: d.show_when.length ? d.show_when : null, required_when: d.required_when.length ? d.required_when : null, version: c.version };
  };
  const run = async (reason: string) => {
    setErr(null);
    try {
      const rules: Record<string, RegisterFormRule> = {};
      for (const c of changed) rules[c.code] = ruleOf(c);
      await save.mutateAsync({ rules, reason });
      setEdits({}); setDlg(false); toast(t('regform.saved'));
    } catch (e) { setErr(errText(e, t)); }
  };
  const sections = useMemo(() => {
    const names: string[] = []; for (const f of fields) { const s = f.section ?? ''; if (!names.includes(s)) names.push(s); }
    return names.map((s) => ({ name: s, fields: fields.filter((f) => (f.section ?? '') === s) }));
  }, [fields]);
  // the columns the conditions read: the person tries a value for each to see the form change
  const read = useMemo(() => {
    const codes = new Set<string>();
    for (const f of fields) { const d = cur(f); for (const x of [...d.show_when, ...d.required_when]) codes.add(x.field); }
    return fields.filter((f) => codes.has(f.code));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields, edits]);

  if (scr.isLoading) return <p className="text-mute">{t('common.loading')}</p>;
  if (scr.isError) return <p role="alert" className="text-lateInk">{t('errors.generic')}</p>;
  return (
    <section className="space-y-3" data-testid="page-register-form">
      <UnsavedGuard scope="settings" dirty={changed.length > 0 && !problem} needsReason label={t('ui.guard_settings')}
        onSave={async (reason) => { try { await save.mutateAsync({ rules: Object.fromEntries(changed.map((c) => [c.code, ruleOf(c)])), reason }); setEdits({}); return true; } catch { return false; } }} />
      <div className="card space-y-2 p-4">
        <h2 className="font-bold">{t('regform.title')}</h2>
        <p className="text-sm text-mute">{t('regform.note')}</p>
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="card space-y-3 p-4" data-testid="regform-list">
          {sections.map((s) => (
            <div key={s.name || 'details'} className="space-y-1">
              <h3 className="text-xs font-bold uppercase text-mute">{s.name || t('regform.no_section')}</h3>
              <ul className="space-y-1">
                {s.fields.map((c) => {
                  const d = cur(c); const dirty = !!edits[c.code] && !same(edits[c.code]!, draftOf(c));
                  return (
                    <li key={c.code}>
                      <button type="button" className={`flex min-h-11 w-full items-center gap-2 rounded-md border px-3 text-start text-sm ${sel === c.code ? 'border-accent bg-card2' : 'border-line hover:bg-hover'}`} data-testid={`regform-field-${c.code}`} aria-pressed={sel === c.code} onClick={() => setSel(c.code)}>
                        <span className="min-w-0 flex-1 truncate">{label(c, lang)}</span>
                        {d.form_width && <span className="chip text-[10px]">{t(`regform.width_${d.form_width}`)}</span>}
                        {d.show_when.length > 0 && <span className="chip text-[10px]" data-testid={`regform-chip-show-${c.code}`}>{t('regform.chip_show')}</span>}
                        {d.required_when.length > 0 && <span className="chip text-[10px]" data-testid={`regform-chip-req-${c.code}`}>{t('regform.chip_required')}</span>}
                        {dirty && <span className="chip bg-waitBg text-[10px] text-waitInk" data-testid={`regform-dirty-${c.code}`}>{t('regform.changed')}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        <div className="space-y-3">
          <div className="card space-y-3 p-4" data-testid="regform-editor">
            {!selected && <p className="text-sm text-mute">{t('regform.pick')}</p>}
            {selected && (() => {
              const d = cur(selected); const why = bad(selected);
              return (
                <>
                  <h3 className="font-bold">{label(selected, lang)} <span className="mono text-xs text-mute" dir="ltr">{selected.code}</span></h3>
                  <label className="block text-sm font-semibold">{t('regform.help_en')}<input className="input mt-1 min-h-11 font-normal" maxLength={300} data-testid="regform-help-en" value={d.help_en} onChange={(e) => patch(selected, { help_en: e.target.value })} /></label>
                  <label className="block text-sm font-semibold">{t('regform.help_ar')}<input className="input mt-1 min-h-11 font-normal" dir="rtl" maxLength={300} data-testid="regform-help-ar" value={d.help_ar} onChange={(e) => patch(selected, { help_ar: e.target.value })} /></label>
                  <label className="block text-sm font-semibold">{t('regform.width')}
                    <select className="input mt-1 min-h-11 font-normal" data-testid="regform-width" value={d.form_width} onChange={(e) => patch(selected, { form_width: e.target.value as Draft['form_width'] })}>
                      <option value="">{t('regform.width_auto')}</option><option value="half">{t('regform.width_half')}</option><option value="full">{t('regform.width_full')}</option>
                    </select>
                  </label>
                  <fieldset className="space-y-1"><legend className="text-sm font-semibold">{t('regform.show_when')}</legend>
                    {(selected.required || selected.derived) && <p className="text-xs text-mute" data-testid="regform-show-locked">{t('regform.show_locked')}</p>}
                    <CondEditor kind="show" value={d.show_when} onChange={(v) => patch(selected, { show_when: v })} fields={fields} self={selected.code} options={options} disabled={selected.required || selected.derived} />
                  </fieldset>
                  <fieldset className="space-y-1"><legend className="text-sm font-semibold">{t('regform.required_when')}</legend>
                    {selected.required && <p className="text-xs text-mute">{t('regform.already_required')}</p>}
                    <CondEditor kind="required" value={d.required_when} onChange={(v) => patch(selected, { required_when: v })} fields={fields} self={selected.code} options={options} disabled={selected.derived} />
                  </fieldset>
                  {why && <p role="alert" className="text-sm text-lateInk" data-testid="regform-problem">{t(why)}</p>}
                </>
              );
            })()}
          </div>
          <div className="card space-y-3 p-4" data-testid="regform-preview">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold">{t('regform.preview')}</h3>
              <div className="flex gap-1" role="group" aria-label={t('regform.preview_size')}>
                <button type="button" className={`btn min-h-11 ${!phone ? 'btn-accent' : ''}`} aria-pressed={!phone} data-testid="regform-desktop" onClick={() => setPhone(false)}><Monitor size={14} />{t('regform.desktop')}</button>
                <button type="button" className={`btn min-h-11 ${phone ? 'btn-accent' : ''}`} aria-pressed={phone} data-testid="regform-phone" onClick={() => setPhone(true)}><Smartphone size={14} />{t('regform.phone')}</button>
              </div>
            </div>
            {read.length > 0 && (
              <div className="space-y-2 rounded-md bg-card2 p-3" data-testid="regform-try">
                <p className="text-xs font-semibold text-mute">{t('regform.try')}</p>
                <div className="flex flex-wrap gap-2">
                  {read.map((f) => (
                    <label key={f.code} className="text-xs">{label(f, lang)}
                      {f.type === 'yes_no'
                        ? <select className="input mt-1 min-h-11 w-full" data-testid={`regform-try-${f.code}`} value={String(sample[f.code] ?? '')} onChange={(e) => setSample((s) => ({ ...s, [f.code]: e.target.value === '' ? '' : e.target.value === 'true' }))}><option value="">—</option><option value="true">{t('common.yes')}</option><option value="false">{t('common.no')}</option></select>
                        : <input className="input mt-1 min-h-11 w-full" data-testid={`regform-try-${f.code}`} value={String(sample[f.code] ?? '')} onChange={(e) => setSample((s) => ({ ...s, [f.code]: e.target.value }))} />}
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div className={`mx-auto space-y-3 rounded-lg border border-line p-3 ${phone ? 'max-w-[22rem]' : 'w-full'}`} data-testid="regform-frame" data-size={phone ? 'phone' : 'desktop'}>
              {sections.map((s) => {
                const shown = s.fields.filter((f) => matches(cur(f).show_when, sample));
                if (shown.length === 0) return null;
                return (
                  <section key={s.name || 'details'} className="space-y-2">
                    <h4 className="text-sm font-semibold">{s.name || t('regform.no_section')}</h4>
                    <div className={`grid gap-3 ${phone ? 'grid-cols-1' : 'grid-cols-2'}`}>
                      {shown.map((f) => {
                        const d = cur(f);
                        const req = f.required || (d.required_when.length > 0 && matches(d.required_when, sample));
                        const help = (lang === 'ar' && d.help_ar) || d.help_en;
                        return (
                          <div key={f.code} data-testid={`regform-pv-${f.code}`} className={d.form_width === 'full' ? 'col-span-full' : ''}>
                            <div className="text-sm text-mute">{label(f, lang)}{req && <span className="ms-1 text-lateInk" data-testid={`regform-pv-req-${f.code}`} aria-hidden="true">*</span>}</div>
                            {help && <p className="text-xs text-mute" data-testid={`regform-pv-help-${f.code}`}>{help}</p>}
                            <div className="mt-1 min-h-11 rounded-md border border-line bg-card2" aria-hidden="true" />
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {changed.length > 0 && <span className="text-sm text-mute" data-testid="regform-count">{t('regform.count', { count: changed.length })}</span>}
        <button type="button" className="btn" data-testid="regform-reset" disabled={changed.length === 0} onClick={() => setEdits({})}>{t('regform.reset')}</button>
        <button type="button" className="btn btn-accent min-h-11" data-testid="regform-save" disabled={changed.length === 0 || !!problem} onClick={() => { setErr(null); setDlg(true); }}>{t('regform.save')}</button>
      </div>
      <FormDialog open={dlg} onClose={() => setDlg(false)} testid="regform-dialog" title={t('regform.save_title', { count: changed.length })} error={err} busy={save.isPending} onSubmit={(r) => void run(r)}>
        <p className="text-sm text-mute">{t('regform.save_note')}</p>
      </FormDialog>
    </section>
  );
}
