import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueries } from '@tanstack/react-query';
import { api, ApiError } from '@/api/client';
import type { RegisterColumnsScreen } from '@/api/types';
import { useColumnImpact, useCreateColumn, useReorderColumns, useUpdateColumn } from '@/api/registerColumns';
import { useListCatalogues } from '@/api/lists';
import { useRegisterLinkCatalogue, useSaveRegisterLinkCatalogue } from '@/api/registerLinks';
import { useRegisterDefs } from '@/api/registers';
import type { RegisterColumn, RegisterColumnCreate, RegisterColumnPatch, RegisterColumnType, RegisterSection } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { LoadingSkeleton } from '@/components/States';
import { linkKey, parseFormula, type VType } from '../lib/columnFormula';
import { PlainInput } from '@/components/fieldTypeLibrary';

/** The types the admin picks, in the order of the picker. `child_list` and `multi_site` are kept for the existing columns only. */
const COLUMN_TYPES: RegisterColumnType[] = ['text', 'long_text', 'number', 'currency', 'percentage', 'date', 'datetime', 'yes_no', 'list', 'multi_list', 'user', 'multi_user', 'site', 'external_party', 'warehouse_item', 'email', 'phone', 'link', 'document', 'computed', 'auto_number', 'scan'];
const FORMULA_OPS = ['sum', 'diff', 'product', 'ratio', 'days_between'] as const;
const NUMERIC: RegisterColumnType[] = ['number', 'currency', 'percentage'];
const DATES: RegisterColumnType[] = ['date', 'datetime'];

/** A code from the English label: lower case, digits and underscores, starting with a letter (the contract's pattern). */
const codeFrom = (s: string) => {
  const c = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+/, '').replace(/([^_])_+$/, '$1').slice(0, 40);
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
  const [op, setOp] = useState<(typeof FORMULA_OPS)[number]>('sum'), [fa, setFa] = useState(''), [fb, setFb] = useState(''), [exprMode, setExprMode] = useState(false), [exprText, setExprText] = useState('');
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
  const fcols = useMemo(() => columns.filter((c) => c.is_active && c.code !== column?.code), [columns, column]);
  const fTypes = useMemo(() => {
    const m: Record<string, VType> = {};
    for (const c of fcols) {
      if (NUMERIC.includes(c.type) || c.type === 'computed') m[c.code] = 'number';
      else if (c.type === 'date') m[c.code] = 'date';
      else if (c.type === 'text' || c.type === 'long_text' || c.type === 'list') m[c.code] = 'text';
    }
    return m;
  }, [fcols]);
  // the declared links of this register, with the columns of each linked register: link(link_field, source_field) in a formula reads that field of the linked record
  const myLinks = useMemo(() => (linkCat.data?.links ?? []).filter((l) => l.from_register === registerKey && l.enabled !== false), [linkCat.data, registerKey]);
  const targets = useQueries({ queries: myLinks.map((l) => ({ queryKey: ['register-columns', l.to_register], enabled: exprMode && type === 'computed', queryFn: () => api.get<RegisterColumnsScreen>(`/registers/${l.to_register}/fields`) })) });
  const linkTypes = useMemo(() => {
    const m: Record<string, VType> = {};
    myLinks.forEach((l, i) => {
      for (const c of targets[i]?.data?.fields ?? []) {
        if (!c.is_active) continue;
        if (NUMERIC.includes(c.type) || c.type === 'computed') m[linkKey(l.field, c.code)] = 'number';
        else if (c.type === 'date') m[linkKey(l.field, c.code)] = 'date';
        else if (c.type === 'text' || c.type === 'long_text' || c.type === 'list') m[linkKey(l.field, c.code)] = 'text';
      }
    });
    return m;
  }, [myLinks, targets]);
  const allTypes = useMemo(() => ({ ...fTypes, ...linkTypes }), [fTypes, linkTypes]);
  const numCodes = useMemo(() => Object.keys(fTypes), [fTypes]);
  const parsed = useMemo(() => (exprMode ? parseFormula(exprText, numCodes, allTypes) : null), [exprMode, exprText, numCodes, allTypes]);
  const formulaOk = type !== 'computed' || (exprMode ? !!parsed && parsed.ok : (!!fa && !!fb && fa !== fb));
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
      const f = type === 'computed' ? { formula: exprMode && parsed && parsed.ok ? { expr: parsed.expr } : { op, a: fa, b: fb } } : {};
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
          <PlainInput type="text" code="col-label-en" value={label_en} onChange={(nv) => setEn(nv)} extra={{ id: "col-en", testid: "col-label-en", className: "input mt-1", maxLength: 200 }} /></div>
        <div><label className="text-sm font-semibold" htmlFor="col-ar">{t('regcols.label_ar')}</label>
          <PlainInput type="text" code="col-label-ar" value={label_ar} onChange={(nv) => setAr(nv)} extra={{ id: "col-ar", testid: "col-label-ar", dir: "rtl", className: "input mt-1", maxLength: 200 }} /></div>
        {!edit && <details data-testid="col-code-details" className="text-sm"><summary className="cursor-pointer text-mute">{t('regcols.code_generated', { code: finalCode || '-' })}</summary>
          <label className="font-semibold" htmlFor="col-code">{t('regcols.code')}</label>

          <PlainInput type="text" code="col-code" value={finalCode} onChange={(nv) => { setCodeTouched(true); setCode(nv.toLowerCase()); }} extra={{ id: "col-code", testid: "col-code", dir: "ltr", className: "input mono mt-1", 'aria-invalid': codeTaken }} />
          <p className="mt-1 text-mute">{t('regcols.code_hint')}</p></details>}
        {edit && <p data-testid="col-code-fixed" className="text-sm"><span className="font-semibold">{t('regcols.code')}: </span><span dir="ltr" className="mono">{column!.code}</span> <span className="text-mute">{t('regcols.code_fixed')}</span></p>}
        <div><label className="text-sm font-semibold" htmlFor="col-type">{t('regcols.type')}</label>
          <select id="col-type" data-testid="col-type" className="input mt-1" value={type} disabled={locked} onChange={(e) => { setType(e.target.value as RegisterColumnType); setConfirm(false); }}>
            {[...new Set([...(edit && !COLUMN_TYPES.includes(column!.type) ? [column!.type] : []), ...COLUMN_TYPES])].map((x) => <option key={x} value={x}>{typeLabel(x)}</option>)}
          </select></div>
        {canLink && (
          <div className="sm:col-span-2" data-testid="col-link-box">
            <label className="flex items-center gap-2 text-sm"><PlainInput type="yes_no" code="col-link-on" value={(linkOn) ? 'true' : ''} onChange={(nv) => { setLinkOn((nv === 'true')); if (!(nv === 'true')) setLinkTo(''); }} disabled={type !== 'text'} extra={{ testid: "col-link-on" }} />{t('regcols.link_on')}</label>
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
      <label className="flex items-center gap-2 text-sm"><PlainInput type="yes_no" code="col-required" value={(required) ? 'true' : ''} onChange={(nv) => setRequired((nv === 'true'))} disabled={locked || type === 'computed' || type === 'auto_number' || type === 'document'} extra={{ testid: "col-required" }} />{t('regcols.required')}</label>
      <p className="-mt-2 text-xs text-mute">{t('regcols.required_note')}</p>

      {isList && (
        <fieldset className="space-y-2 rounded border border-line p-3" data-testid="col-list-box">
          <legend className="px-1 text-sm font-semibold">{t('regcols.list_legend')}</legend>
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-1"><PlainInput type="radio" code="col-list-existing" value={(!newList) ? 'true' : ''} onChange={() => setNewList(false)} extra={{ name: "col-list-mode", testid: "col-list-existing" }} />{t('regcols.list_existing')}</label>
            <label className="flex items-center gap-1"><PlainInput type="radio" code="col-list-new" value={(newList) ? 'true' : ''} onChange={() => setNewList(true)} extra={{ name: "col-list-mode", testid: "col-list-new" }} />{t('regcols.list_new')}</label>
          </div>
          {!newList
            ? <select className="input" aria-label={t('regcols.list_existing')} data-testid="col-list-pick" value={catalogue} onChange={(e) => setCatalogue(e.target.value)}>
                <option value="">{t('regcols.list_pick')}</option>{(lists.data ?? []).map((c) => <option key={c.code} value={c.code}>{(i18n.language === 'ar' && c.name_ar) || c.name_en}</option>)}
              </select>
            : <>
                <PlainInput type="text" code="col-list-name" value={listName} onChange={(nv) => setListName(nv)} extra={{ className: "input", testid: "col-list-name", 'aria-label': t('regcols.list_name'), placeholder: t('regcols.list_name') }} />
                <PlainInput type="longtext" code="col-list-values" value={listValues} onChange={(nv) => setListValues(nv)} extra={{ className: "input min-h-20", testid: "col-list-values", 'aria-label': t('regcols.list_values'), placeholder: t('regcols.list_values') }} />
                <p className="text-xs text-mute">{t('regcols.list_values_note', { count: valueList.length })}</p>
              </>}
        </fieldset>
      )}

      {type === 'computed' && (
        <fieldset className="grid gap-2 rounded border border-line p-3 sm:grid-cols-3" data-testid="col-formula-box">
          <legend className="px-1 text-sm font-semibold">{t('regcols.formula')}</legend>
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><PlainInput type="yes_no" code="col-formula-expr-switch" value={(exprMode) ? 'true' : ''} onChange={(nv) => setExprMode((nv === 'true'))} extra={{ testid: "col-formula-expr-switch" }} />{t('regcols.formula_expr_switch')}</label>
          {exprMode && <>
            <PlainInput type="text" code="col-formula-expr" value={exprText} onChange={(nv) => setExprText(nv)} extra={{ className: "input mono sm:col-span-3", dir: "ltr", testid: "col-formula-expr", 'aria-label': t('regcols.formula_expr'), placeholder: "(price*qty)-discount" }} />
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
          <p className="text-xs text-mute sm:col-span-3">{t('regcols.computed_note')}</p>
        </fieldset>
      )}
      {type === 'currency' && (
        <div><label className="text-sm font-semibold" htmlFor="col-currency">{t('regcols.currency_code')}</label>
          <PlainInput type="text" code="col-currency" value={cur} onChange={(nv) => setCur(nv.toUpperCase())} extra={{ id: "col-currency", className: "input mt-1 mono w-32", dir: "ltr", maxLength: 3, placeholder: "USD", testid: "col-currency" }} />
          <p className="text-xs text-mute">{t('regcols.currency_note')}</p></div>
      )}
      {type === 'auto_number' && (
        <fieldset className="grid gap-2 rounded border border-line p-3 sm:grid-cols-4" data-testid="col-autonum-box">
          <legend className="px-1 text-sm font-semibold">{t('regcols.autonum')}</legend>
          <label className="text-sm">{t('regcols.autonum_prefix')}<PlainInput type="text" code="col-autonum-prefix" value={an.prefix} onChange={(nv) => setAn({ ...an, prefix: nv })} extra={{ className: "input mt-1 mono", dir: "ltr", maxLength: 12, testid: "col-autonum-prefix" }} /></label>
          <label className="text-sm">{t('regcols.autonum_pad')}<PlainInput type="number" code="col-autonum-pad" value={String((an.pad) ?? '')} onChange={(nv) => setAn({ ...an, pad: Number(nv) })} extra={{ className: "input mt-1", min: 1, max: 10, testid: "col-autonum-pad" }} /></label>
          <label className="text-sm">{t('regcols.autonum_start')}<PlainInput type="number" code="col-autonum-start" value={String((an.start) ?? '')} onChange={(nv) => setAn({ ...an, start: Number(nv) })} extra={{ className: "input mt-1", min: 1, testid: "col-autonum-start" }} /></label>
          <label className="flex items-center gap-2 pt-6 text-sm"><PlainInput type="yes_no" code="col-autonum-yearly" value={(an.yearly) ? 'true' : ''} onChange={(nv) => setAn({ ...an, yearly: (nv === 'true') })} extra={{ testid: "col-autonum-yearly" }} />{t('regcols.autonum_yearly')}</label>
          <p className="text-xs text-mute sm:col-span-4" data-testid="col-autonum-preview">{t('regcols.autonum_preview', { example: `${an.prefix}${an.yearly ? `${new Date().getFullYear()}-` : ''}${String(an.start).padStart(an.pad, '0')}` })}</p>
        </fieldset>
      )}
      {type === 'document' && <p className="text-sm text-mute" data-testid="col-document-note">{t('regcols.document_note')}</p>}

      <fieldset className="rounded border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t('regcols.visibility')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {(['in_list', 'in_filter', 'in_template', 'in_export'] as const).map((k) => <label key={k} className="flex items-center gap-1"><PlainInput type="yes_no" code="field" value={(vis[k]) ? 'true' : ''} onChange={() => flip(k)} extra={{ testid: `col-${k}` }} />{t(`regcols.${k}`)}</label>)}
        </div>
      </fieldset>

      {typeChanged && (
        <div className="space-y-2 rounded border border-line bg-card2 p-3" data-testid="col-conversion" aria-live="polite">
          <p className="font-semibold">{t('regcols.conv_title', { from: typeLabel(column!.type), to: typeLabel(type) })}</p>
          {impact.isLoading && <LoadingSkeleton rows={3} />}
          {conv && (conv.failed ?? 0) === 0 && <>
            <p data-testid="col-conv-ok">{t('regcols.conv_ok', { count: conv.convertible ?? 0 })}</p>
            {(conv.rewritten ?? 0) > 0 && <label className="flex items-center gap-2 text-sm"><PlainInput type="yes_no" code="col-conv-confirm" value={(confirm) ? 'true' : ''} onChange={(nv) => setConfirm((nv === 'true'))} extra={{ testid: "col-conv-confirm" }} />{t('regcols.conv_confirm', { count: conv.rewritten ?? 0 })}</label>}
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
