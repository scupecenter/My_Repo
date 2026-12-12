import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useColumnImpact, useCreateColumn, useReorderColumns, useTestFormula, useUpdateColumn } from '@/api/registerColumns';
import { useListCatalogues } from '@/api/lists';
import { useRegisterLinkCatalogue, useSaveRegisterLinkCatalogue } from '@/api/registerLinks';
import { useRegisterDefs } from '@/api/registers';
import { ApiError } from '@/api/client';
import type { RegisterColumn, RegisterColumnCreate, RegisterColumnPatch, RegisterColumnType, RegisterSection } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { LoadingSkeleton } from '@/components/States';
import { formulaColumns, formulaDisplay, parseFormula } from '../lib/columnFormula';

/** The types the admin picks, in the order of the picker. `child_list` and `multi_site` are kept for the existing columns only. */
export const COLUMN_TYPES: RegisterColumnType[] = ['text', 'long_text', 'number', 'currency', 'percentage', 'date', 'datetime', 'yes_no', 'list', 'multi_list', 'user', 'multi_user', 'site', 'external_party', 'warehouse_item', 'email', 'phone', 'link', 'document', 'computed', 'auto_number', 'scan'];
const FORMULA_OPS = ['sum', 'diff', 'product', 'ratio', 'days_between'] as const;
const NUMERIC: RegisterColumnType[] = ['number', 'currency', 'percentage'];
const DATES: RegisterColumnType[] = ['date', 'datetime'];

/** A code from the English label: lower case, digits and underscores, starting with a letter (the contract's pattern). */
export const codeFrom = (s: string) => {
  const c = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return /^[a-z]/.test(c) ? c : c ? `c_${c}`.slice(0, 40) : '';
};

export type Place = { code: string; side: 'before' | 'after' } | null;

/**
 * Add or edit a register column (contract 0.15.13). Protected columns (`is_system`) accept only the names, the section and the visibility: the rest is shown
 * locked with the reason. A change of type shows the conversion preview first: it is allowed when every value converts, and the failing values are listed
 * otherwise. The list type picks a catalogue or creates one with its values in the same dialog.
 */
type Props = { open: boolean; onClose: () => void; registerKey: string; column?: RegisterColumn; columns: RegisterColumn[]; sections: RegisterSection[]; place?: Place };
export function ColumnDialog(p: Props) {
  // the form state starts from the column each time the dialog opens: a fresh instance, not an effect that resets it
  return p.open ? <ColumnForm key={p.column?.code ?? `new-${p.place?.code ?? ''}-${p.place?.side ?? ''}`} {...p} /> : null;
}

function ColumnForm({ open, onClose, registerKey, column, columns, sections, place }: Props) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const edit = !!column;
  const locked = !!column?.is_system;
  const create = useCreateColumn(registerKey), update = useUpdateColumn(registerKey), reorder = useReorderColumns(registerKey);
  const lists = useListCatalogues(false);
  // "Link to register" (LS-3): a text column plus one declaration in Settings > Register links, in one step (no new column type, the link catalogue stays the one place)
  const linkCat = useRegisterLinkCatalogue(), saveLinks = useSaveRegisterLinkCatalogue(), regDefs = useRegisterDefs();
  const [linkOn, setLinkOn] = useState(false), [linkTo, setLinkTo] = useState('');
  const [label_en, setEn] = useState(column?.label_en ?? ''), [label_ar, setAr] = useState(column?.label_ar ?? ''), [code, setCode] = useState(''), [codeTouched, setCodeTouched] = useState(false);
  const [type, setType] = useState<RegisterColumnType>(column?.type ?? 'text');
  const [required, setRequired] = useState(!!column?.required), [section, setSection] = useState(column?.section ?? '');
  const [catalogue, setCatalogue] = useState(column?.list_catalogue ?? ''), [newList, setNewList] = useState(false), [listName, setListName] = useState(''), [listValues, setListValues] = useState('');
  // C3-7 (10422): an existing formula loads into the controls (an expression as text, a two-column form as its two columns), so a computed
  // column's formula can be edited — the dialog never sent it on edit before.
  const initFormula = column?.formula as { op?: (typeof FORMULA_OPS)[number]; a?: string; b?: string; expr?: unknown; metric_key?: string } | undefined;
  const [op, setOp] = useState<(typeof FORMULA_OPS)[number]>(initFormula?.op && FORMULA_OPS.includes(initFormula.op) ? initFormula.op : 'sum'), [fa, setFa] = useState(initFormula?.a ?? ''), [fb, setFb] = useState(initFormula?.b ?? ''), [exprMode, setExprMode] = useState(!!initFormula?.expr), [exprText, setExprText] = useState(initFormula?.expr ? formulaDisplay(initFormula) ?? '' : '');
  const [metricKey, setMetricKey] = useState(initFormula?.metric_key ?? '');
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [testRes, setTestRes] = useState<{ value: number | null } | null>(null);
  const [testErr, setTestErr] = useState<string | null>(null);
  const test = useTestFormula(registerKey);
  const [an, setAn] = useState({ prefix: column?.auto_number?.prefix ?? '', pad: column?.auto_number?.pad ?? 4, yearly: column?.auto_number?.yearly ?? false, start: column?.auto_number?.start ?? 1 });
  const [cur, setCur] = useState(column?.currency ?? '');
  const [vis, setVis] = useState({ in_list: column?.in_list ?? true, in_filter: column?.in_filter ?? true, in_template: column?.in_template ?? true, in_export: column?.in_export ?? true });
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ record_id?: string; value?: unknown; message?: string }[] | null>(null);

  const typeChanged = edit && !locked && type !== column!.type;
  const impact = useColumnImpact(registerKey, typeChanged ? column!.code : null, typeChanged ? type : undefined);
  const conv = typeChanged ? impact.data?.conversion : null;
  const isList = type === 'list' || type === 'multi_list';
  const secName = (s: RegisterSection) => (i18n.language === 'ar' && s.name_ar) || s.name_en;
  const sameKind = (c: RegisterColumn, kinds: RegisterColumnType[]) => c.is_active && c.code !== column?.code && kinds.includes(c.type);
  const pickA = useMemo(() => columns.filter((c) => sameKind(c, op === 'days_between' ? DATES : NUMERIC)), [columns, op, column]); // eslint-disable-line react-hooks/exhaustive-deps
  const valueList = listValues.split(/[\n,;]/).map((x) => x.trim()).filter(Boolean);
  const finalCode = edit ? column!.code : (codeTouched ? code : codeFrom(label_en));
  const codeTaken = !edit && columns.some((c) => c.code === finalCode);
  const listOk = !isList || (newList ? !!listName.trim() && valueList.length > 0 : !!catalogue);
  const numCodes = useMemo(() => columns.filter((c) => sameKind(c, NUMERIC) && c.type !== 'computed').map((c) => c.code), [columns, column]); // eslint-disable-line react-hooks/exhaustive-deps
  const parsed = useMemo(() => (exprMode ? parseFormula(exprText, numCodes) : null), [exprMode, exprText, numCodes]);
  const metricOk = !metricKey.trim() || /^[a-z][a-z0-9_.]{0,79}$/.test(metricKey.trim());
  const formulaOk = type !== 'computed' || ((exprMode ? !!parsed && parsed.ok : (!!fa && !!fb && fa !== fb)) && metricOk);
  // C3-7 (10422): the formula as drafted now, and the columns it reads (the sample inputs of a test).
  const draftFormula = type === 'computed' ? (exprMode && parsed && parsed.ok ? { expr: parsed.expr } : { op, a: fa, b: fb }) : null;
  const sampleCodes = draftFormula ? formulaColumns(draftFormula) : [];
  const runTest = async () => {
    if (!draftFormula) return;
    setTestRes(null); setTestErr(null);
    const data: Record<string, number | string | null> = {};
    for (const c of sampleCodes) {
      const v = (samples[c] ?? '').trim();
      if (!v) { data[c] = null; continue; }
      const n = Number(v);
      data[c] = Number.isFinite(n) ? n : v;
    }
    try { setTestRes(await test.mutateAsync({ formula: draftFormula, data })); }
    catch (e) { setTestErr(errText(e, t)); }
  };
  const anOk = type !== 'auto_number' || (/^[A-Za-z0-9_./-]{0,12}$/.test(an.prefix) && Number.isInteger(an.pad) && an.pad >= 1 && an.pad <= 10 && Number.isInteger(an.start) && an.start >= 1);
  const curOk = type !== 'currency' || /^([A-Z]{3})?$/.test(cur);
  const convOk = !typeChanged || (!!conv && conv.failed === 0 && (conv.convertible ?? 0) >= 0 && (!(conv.rewritten ?? 0) || confirm));
  const linkOk = !linkOn || !!linkTo;
  const ready = linkOk && !!label_en.trim() && (edit || (!!finalCode && !codeTaken)) && listOk && formulaOk && anOk && curOk && convOk && !(typeChanged && (impact.isLoading || !conv));
  const busy = create.isPending || update.isPending || reorder.isPending || saveLinks.isPending;
  const canLink = !edit && !!linkCat.data?.can_edit;

  const newListBody = newList && isList ? { name_en: listName.trim(), values: valueList.map((v) => ({ label_en: v })) } : undefined;
  const submit = async (reason: string) => {
    setErr(null); setBlocked(null);
    try {
      const names = { label_en: label_en.trim(), label_ar: label_ar.trim() || null };
      const where = { section: section || null };
      const f = type === 'computed' ? { formula: { ...(exprMode && parsed && parsed.ok ? { expr: parsed.expr } : { op, a: fa, b: fb }), ...(metricKey.trim() ? { metric_key: metricKey.trim() } : {}) } } : {};
      const f2 = type === 'auto_number' ? { auto_number: an } : {};
      const f3 = type === 'currency' && cur !== (column?.currency ?? '') ? { currency: cur || null } : {};
      const lst = isList ? (newListBody ? { new_list: newListBody } : { list_catalogue: catalogue }) : {};
      if (!edit) {
        const body: RegisterColumnCreate = { code: finalCode, field_type: linkOn ? 'text' : type, required, ...names, ...where, ...f, ...f2, ...(cur ? f3 : {}), ...lst, ...vis, reason };
        const r = await create.mutateAsync(body);
        if (linkOn && linkTo) {
          await saveLinks.mutateAsync({ version: linkCat.data?.version, links: [...(linkCat.data?.links ?? []), { from_register: registerKey, field: r.code, to_register: linkTo, enabled: true, enforce: false, same_site: false }], reason });
        }
        if (place) {
          const codes = columns.map((c) => c.code).filter((c) => c !== r.code);
          const i = codes.indexOf(place.code);
          codes.splice(i < 0 ? codes.length : place.side === 'before' ? i : i + 1, 0, r.code);
          await reorder.mutateAsync({ codes, reason });
        }
        toast(t('regcols.added', { name: label_en.trim() }));
      } else {
        const patch: RegisterColumnPatch = { ...names, ...where, ...vis, reason };
        if (!locked) {
          if (required !== !!column!.required) patch.required = required;
          if (typeChanged) { patch.field_type = type; Object.assign(patch, f, lst); if (conv && (conv.rewritten ?? 0) > 0) patch.confirm_conversion = true; }
          // C3-7 (10422): a computed column's formula is sent on edit when it changed (not only on a type change, as before).
          else if (type === 'computed' && JSON.stringify(f.formula) !== JSON.stringify(column?.formula ?? null)) Object.assign(patch, f);
          else if (type === 'auto_number') Object.assign(patch, f2);
          if (type === 'currency') Object.assign(patch, f3);
          else if (isList && (newListBody || catalogue !== (column!.list_catalogue ?? ''))) Object.assign(patch, lst);
        }
        const r = await update.mutateAsync({ code: column!.code, version: column!.version, patch });
        toast(r.converted ? t('regcols.saved_converted', { count: r.converted }) : t('regcols.saved'));
        if (r.records_missing_value) toast(t('regcols.required_missing', { count: r.records_missing_value }));
      }
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'conversion_blocked') setBlocked(((e.problem as unknown as { failures?: { record_id?: string; value?: unknown; message?: string }[] }).failures) ?? []);
      setErr(errText(e, t));
    }
  };

  const typeLabel = (x: RegisterColumnType) => t(`regcols.type_${x}`);
  const flip = (k: keyof typeof vis) => setVis((v) => ({ ...v, [k]: !v[k] }));
  return (
    <FormDialog inline open={open} onClose={onClose} testid="column-dialog" wide title={edit ? t('regcols.edit_title', { code: column!.code }) : t('regcols.add_title')} onSubmit={(r) => void submit(r)} busy={busy} disabled={!ready} error={err}>
      {!edit && <p className="rounded border border-line bg-card2 p-2 text-sm" data-testid="column-add-impact">{t(vis.in_template ? 'regcols.add_impact_tpl' : 'regcols.add_impact')}</p>}
      {locked && <p className="rounded border border-line bg-card2 p-2 text-sm" data-testid="column-protected">{t('regcols.protected_note', { reason: column!.system_reason ?? '' })}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="text-sm font-semibold" htmlFor="col-en">{t('regcols.label_en')}</label>
          <input id="col-en" data-testid="col-label-en" className="input mt-1" value={label_en} maxLength={200} onChange={(e) => setEn(e.target.value)} /></div>
        <div><label className="text-sm font-semibold" htmlFor="col-ar">{t('regcols.label_ar')}</label>
          <input id="col-ar" data-testid="col-label-ar" dir="rtl" className="input mt-1" value={label_ar} maxLength={200} onChange={(e) => setAr(e.target.value)} /></div>
        {!edit && <details data-testid="col-code-details" className="text-sm"><summary className="cursor-pointer text-mute">{t('regcols.code_generated', { code: finalCode || '-' })}</summary>
          <label className="font-semibold" htmlFor="col-code">{t('regcols.code')}</label>

          <input id="col-code" data-testid="col-code" dir="ltr" className="input mono mt-1" value={finalCode} onChange={(e) => { setCodeTouched(true); setCode(e.target.value.toLowerCase()); }} aria-invalid={codeTaken} />
          <p className="mt-1 text-mute">{t('regcols.code_hint')}</p></details>}
        {edit && <p data-testid="col-code-fixed" className="text-sm"><span className="font-semibold">{t('regcols.code')}: </span><span dir="ltr" className="mono">{column!.code}</span> <span className="text-mute">{t('regcols.code_fixed')}</span></p>}
        <div><label className="text-sm font-semibold" htmlFor="col-type">{t('regcols.type')}</label>
          <select id="col-type" data-testid="col-type" className="input mt-1" value={type} disabled={locked} onChange={(e) => { setType(e.target.value as RegisterColumnType); setConfirm(false); }}>
            {[...new Set([...(edit && !COLUMN_TYPES.includes(column!.type) ? [column!.type] : []), ...COLUMN_TYPES])].map((x) => <option key={x} value={x}>{typeLabel(x)}</option>)}
          </select></div>
        {canLink && (
          <div className="sm:col-span-2" data-testid="col-link-box">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="col-link-on" checked={linkOn} disabled={type !== 'text'} onChange={(e) => { setLinkOn(e.target.checked); if (!e.target.checked) setLinkTo(''); }} />{t('regcols.link_on')}</label>
            {linkOn && (
              <select className="input mt-1" data-testid="col-link-to" aria-label={t('regcols.link_target')} value={linkTo} onChange={(e) => setLinkTo(e.target.value)}>
                <option value="">{t('regcols.link_target')}</option>
                {(regDefs.data ?? []).filter((d) => d.register_key !== registerKey).map((d) => <option key={d.register_key} value={d.register_key}>{(i18n.language === 'ar' && d.name_ar) || d.name_en}</option>)}
              </select>
            )}
            <p className="mt-1 text-xs text-mute">{t('regcols.link_note')}</p>
          </div>
        )}
        <div><label className="text-sm font-semibold" htmlFor="col-section">{t('regcols.section')}</label>
          <select id="col-section" data-testid="col-section" className="input mt-1" value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="">{t('regcols.no_section')}</option>{sections.map((s) => <option key={s.id} value={s.name_en}>{secName(s)}</option>)}
          </select></div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="col-required" checked={required} disabled={locked || type === 'computed' || type === 'auto_number' || type === 'document'} onChange={(e) => setRequired(e.target.checked)} />{t('regcols.required')}</label>
      <p className="-mt-2 text-xs text-mute">{t('regcols.required_note')}</p>

      {isList && (
        <fieldset className="space-y-2 rounded border border-line p-3" data-testid="col-list-box">
          <legend className="px-1 text-sm font-semibold">{t('regcols.list_legend')}</legend>
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-1"><input type="radio" name="col-list-mode" data-testid="col-list-existing" checked={!newList} onChange={() => setNewList(false)} />{t('regcols.list_existing')}</label>
            <label className="flex items-center gap-1"><input type="radio" name="col-list-mode" data-testid="col-list-new" checked={newList} onChange={() => setNewList(true)} />{t('regcols.list_new')}</label>
          </div>
          {!newList
            ? <select className="input" aria-label={t('regcols.list_existing')} data-testid="col-list-pick" value={catalogue} onChange={(e) => setCatalogue(e.target.value)}>
                <option value="">{t('regcols.list_pick')}</option>{(lists.data ?? []).map((c) => <option key={c.code} value={c.code}>{(i18n.language === 'ar' && c.name_ar) || c.name_en}</option>)}
              </select>
            : <>
                <input className="input" data-testid="col-list-name" aria-label={t('regcols.list_name')} placeholder={t('regcols.list_name')} value={listName} onChange={(e) => setListName(e.target.value)} />
                <textarea className="input min-h-20" data-testid="col-list-values" aria-label={t('regcols.list_values')} placeholder={t('regcols.list_values')} value={listValues} onChange={(e) => setListValues(e.target.value)} />
                <p className="text-xs text-mute">{t('regcols.list_values_note', { count: valueList.length })}</p>
              </>}
        </fieldset>
      )}

      {type === 'computed' && (
        <fieldset className="grid gap-2 rounded border border-line p-3 sm:grid-cols-3" data-testid="col-formula-box">
          <legend className="px-1 text-sm font-semibold">{t('regcols.formula')}</legend>
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" data-testid="col-formula-expr-switch" checked={exprMode} onChange={(e) => setExprMode(e.target.checked)} />{t('regcols.formula_expr_switch')}</label>
          {exprMode && <>
            <input className="input mono sm:col-span-3" dir="ltr" data-testid="col-formula-expr" aria-label={t('regcols.formula_expr')} placeholder="(price*qty)-discount" value={exprText} onChange={(e) => setExprText(e.target.value)} />
            <p className={`text-xs sm:col-span-3 ${parsed && !parsed.ok && parsed.error !== 'empty' ? 'text-lateInk' : 'text-mute'}`} role={parsed && !parsed.ok && parsed.error !== 'empty' ? 'alert' : undefined} data-testid="col-formula-expr-note">
              {parsed && !parsed.ok && parsed.error !== 'empty' ? t(`regcols.formula_err_${parsed.error}`, { name: parsed.detail ?? '' }) : t('regcols.formula_expr_help', { codes: numCodes.join(', ') })}
            </p>
          </>}
          {!exprMode && <>
          <select className="input" aria-label={t('regcols.formula_op')} data-testid="col-formula-op" value={op} onChange={(e) => { setOp(e.target.value as typeof op); setFa(''); setFb(''); }}>
            {FORMULA_OPS.map((o) => <option key={o} value={o}>{t(`regcols.op_${o}`)}</option>)}
          </select>
          <select className="input" aria-label={t('regcols.formula_a')} data-testid="col-formula-a" value={fa} onChange={(e) => setFa(e.target.value)}>
            <option value="">{t('regcols.formula_a')}</option>{pickA.map((c) => <option key={c.code} value={c.code}>{c.label_en}</option>)}
          </select>
          <select className="input" aria-label={t('regcols.formula_b')} data-testid="col-formula-b" value={fb} onChange={(e) => setFb(e.target.value)}>
            <option value="">{t('regcols.formula_b')}</option>{pickA.map((c) => <option key={c.code} value={c.code}>{c.label_en}</option>)}
          </select>
          </>}
          <label className="text-sm sm:col-span-3">{t('regcols.formula_metric_key')}
            <input className="input mono mt-1 w-full" dir="ltr" data-testid="col-formula-metric-key" aria-label={t('regcols.formula_metric_key')} placeholder="pmo.risk.exposure" value={metricKey} onChange={(e) => setMetricKey(e.target.value)} />
          </label>
          {!metricOk && <p className="text-xs text-lateInk sm:col-span-3" role="alert">{t('regcols.formula_metric_key_bad')}</p>}
          <p className="text-xs text-mute sm:col-span-3">{t('regcols.formula_metric_key_note')}</p>
          {sampleCodes.length > 0 && (
            <div className="space-y-2 sm:col-span-3" data-testid="col-formula-test-box">
              <p className="text-sm font-semibold">{t('regcols.formula_test')}</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {sampleCodes.map((c) => (
                  <label key={c} className="text-sm">{c}
                    <input className="input mt-1 w-full" dir="ltr" data-testid={`col-formula-sample-${c}`} aria-label={c} value={samples[c] ?? ''} onChange={(e) => setSamples({ ...samples, [c]: e.target.value })} />
                  </label>
                ))}
              </div>
              <button type="button" className="btn" data-testid="col-formula-test" disabled={!formulaOk || test.isPending} onClick={() => void runTest()}>{t('regcols.formula_test_btn')}</button>
              {testRes && <p className="text-sm" data-testid="col-formula-test-result">{t('regcols.formula_test_result', { value: testRes.value === null ? '–' : String(testRes.value) })}</p>}
              {testErr && <p className="text-sm text-lateInk" role="alert" data-testid="col-formula-test-error">{testErr}</p>}
            </div>
          )}
          <p className="text-xs text-mute sm:col-span-3">{t('regcols.computed_note')}</p>
        </fieldset>
      )}
      {type === 'currency' && (
        <div><label className="text-sm font-semibold" htmlFor="col-currency">{t('regcols.currency_code')}</label>
          <input id="col-currency" className="input mt-1 mono w-32" dir="ltr" maxLength={3} placeholder="USD" data-testid="col-currency" value={cur} onChange={(e) => setCur(e.target.value.toUpperCase())} />
          <p className="text-xs text-mute">{t('regcols.currency_note')}</p></div>
      )}
      {type === 'auto_number' && (
        <fieldset className="grid gap-2 rounded border border-line p-3 sm:grid-cols-4" data-testid="col-autonum-box">
          <legend className="px-1 text-sm font-semibold">{t('regcols.autonum')}</legend>
          <label className="text-sm">{t('regcols.autonum_prefix')}<input className="input mt-1 mono" dir="ltr" maxLength={12} data-testid="col-autonum-prefix" value={an.prefix} onChange={(e) => setAn({ ...an, prefix: e.target.value })} /></label>
          <label className="text-sm">{t('regcols.autonum_pad')}<input className="input mt-1" type="number" min={1} max={10} data-testid="col-autonum-pad" value={an.pad} onChange={(e) => setAn({ ...an, pad: Number(e.target.value) })} /></label>
          <label className="text-sm">{t('regcols.autonum_start')}<input className="input mt-1" type="number" min={1} data-testid="col-autonum-start" value={an.start} onChange={(e) => setAn({ ...an, start: Number(e.target.value) })} /></label>
          <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" data-testid="col-autonum-yearly" checked={an.yearly} onChange={(e) => setAn({ ...an, yearly: e.target.checked })} />{t('regcols.autonum_yearly')}</label>
          <p className="text-xs text-mute sm:col-span-4" data-testid="col-autonum-preview">{t('regcols.autonum_preview', { example: `${an.prefix}${an.yearly ? `${new Date().getFullYear()}-` : ''}${String(an.start).padStart(an.pad, '0')}` })}</p>
        </fieldset>
      )}
      {type === 'document' && <p className="text-sm text-mute" data-testid="col-document-note">{t('regcols.document_note')}</p>}

      <fieldset className="rounded border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t('regcols.visibility')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {(['in_list', 'in_filter', 'in_template', 'in_export'] as const).map((k) => <label key={k} className="flex items-center gap-1"><input type="checkbox" data-testid={`col-${k}`} checked={vis[k]} onChange={() => flip(k)} />{t(`regcols.${k}`)}</label>)}
        </div>
      </fieldset>

      {typeChanged && (
        <div className="space-y-2 rounded border border-line bg-card2 p-3" data-testid="col-conversion" aria-live="polite">
          <p className="font-semibold">{t('regcols.conv_title', { from: typeLabel(column!.type), to: typeLabel(type) })}</p>
          {impact.isLoading && <LoadingSkeleton rows={3} />}
          {conv && (conv.failed ?? 0) === 0 && <>
            <p data-testid="col-conv-ok">{t('regcols.conv_ok', { count: conv.convertible ?? 0 })}</p>
            {(conv.rewritten ?? 0) > 0 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="col-conv-confirm" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />{t('regcols.conv_confirm', { count: conv.rewritten ?? 0 })}</label>}
          </>}
          {conv && (conv.failed ?? 0) > 0 && <>
            <p role="alert" className="text-lateInk" data-testid="col-conv-failed">{t('regcols.conv_failed', { count: conv.failed ?? 0 })}</p>
            <ul className="max-h-32 overflow-auto text-sm" data-testid="col-conv-failures">{(conv.failures ?? []).slice(0, 20).map((x, i) => <li key={i}><span className="mono">{String(x.value ?? '')}</span> <span className="text-mute">{x.message}</span></li>)}</ul>
          </>}
        </div>
      )}
      {blocked && blocked.length > 0 && <ul className="max-h-32 overflow-auto text-sm" data-testid="col-blocked">{blocked.slice(0, 20).map((x, i) => <li key={i}><span className="mono">{String(x.value ?? '')}</span> <span className="text-mute">{x.message}</span></li>)}</ul>}
    </FormDialog>
  );
}
