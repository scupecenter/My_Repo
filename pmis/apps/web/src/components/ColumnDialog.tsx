import { PlainInput } from '@/components/fieldTypeLibrary';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useColumnImpact, useCreateColumn, useReorderColumns, useUpdateColumn } from '@/api/registerColumns';
import { useListCatalogues } from '@/api/lists';
import { useRegisterLinkCatalogue, useSaveRegisterLinkCatalogue } from '@/api/registerLinks';
import { useRegisterDefs } from '@/api/registers';
import { ApiError } from '@/api/client';
import type { RegisterColumn, RegisterColumnCreate, RegisterColumnPatch, RegisterColumnType, RegisterSection } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { parseFormula } from '../lib/columnFormula';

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
  const numCodes = useMemo(() => columns.filter((c) => sameKind(c, NUMERIC) && c.type !== 'computed').map((c) => c.code), [columns, column]); // eslint-disable-line react-hooks/exhaustive-deps
  const parsed = useMemo(() => (exprMode ? parseFormula(exprText, numCodes) : null), [exprMode, exprText, numCodes]);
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
          <PlainInput type="text" code="label_en" value={label_en} onChange={setEn} extra={{ id: 'col-en', testid: 'col-label-en', className: 'input mt-1', maxLength: 200 }} /></div>
        <div><label className="text-sm font-semibold" htmlFor="col-ar">{t('regcols.label_ar')}</label>
          <PlainInput type="text" code="label_ar" value={label_ar} onChange={setAr} extra={{ id: 'col-ar', testid: 'col-label-ar', className: 'input mt-1', dir: 'rtl', maxLength: 200 }} /></div>
        {!edit && <details data-testid="col-code-details" className="text-sm"><summary className="cursor-pointer text-mute">{t('regcols.code_generated', { code: finalCode || '-' })}</summary>
          <label className="font-semibold" htmlFor="col-code">{t('regcols.code')}</label>

          <PlainInput type="text" code="code" value={finalCode} onChange={(v) => { setCodeTouched(true); setCode(v.toLowerCase()); }} extra={{ id: 'col-code', testid: 'col-code', className: 'input mono mt-1', dir: 'ltr', 'aria-invalid': codeTaken }} />
          <p className="mt-1 text-mute">{t('regcols.code_hint')}</p></details>}
        {edit && <p data-testid="col-code-fixed" className="text-sm"><span className="font-semibold">{t('regcols.code')}: </span><span dir="ltr" className="mono">{column!.code}</span> <span className="text-mute">{t('regcols.code_fixed')}</span></p>}
        <div><label className="text-sm font-semibold" htmlFor="col-type">{t('regcols.type')}</label>
          <PlainInput type="list" code="type" value={type} disabled={locked} onChange={(v) => { setType(v as RegisterColumnType); setConfirm(false); }} extra={{ id: 'col-type', testid: 'col-type', className: 'input mt-1' }} options={[...new Set([...(edit && !COLUMN_TYPES.includes(column!.type) ? [column!.type] : []), ...COLUMN_TYPES])].map((x) => ({ value: x, label: typeLabel(x) }))} /></div>
        {canLink && (
          <div className="sm:col-span-2" data-testid="col-link-box">
            <label className="flex items-center gap-2 text-sm"><PlainInput type="yes_no" code="link_on" value={linkOn ? 'true' : ''} disabled={type !== 'text'} onChange={(v) => { setLinkOn(v === 'true'); if (v !== 'true') setLinkTo(''); }} extra={{ testid: 'col-link-on' }} />{t('regcols.link_on')}</label>
            {linkOn && (
              <PlainInput type="list" code="link_to" value={linkTo} onChange={setLinkTo} extra={{ testid: 'col-link-to', className: 'input mt-1', 'aria-label': t('regcols.link_target') }} options={[{ value: '', label: t('regcols.link_target') }, ...(regDefs.data ?? []).filter((d) => d.register_key !== registerKey).map((d) => ({ value: d.register_key, label: (i18n.language === 'ar' && d.name_ar) || d.name_en }))]} />
            )}
            <p className="mt-1 text-xs text-mute">{t('regcols.link_note')}</p>
          </div>
        )}
        <div><label className="text-sm font-semibold" htmlFor="col-section">{t('regcols.section')}</label>
          <PlainInput type="list" code="section" value={section} onChange={setSection} extra={{ id: 'col-section', testid: 'col-section', className: 'input mt-1' }} options={[{ value: '', label: t('regcols.no_section') }, ...sections.map((x) => ({ value: x.name_en, label: secName(x) }))]} /></div>
      </div>
      <label className="flex items-center gap-2 text-sm"><PlainInput type="yes_no" code="required" value={required ? 'true' : ''} disabled={locked || type === 'computed' || type === 'auto_number' || type === 'document'} onChange={(v) => setRequired(v === 'true')} extra={{ testid: 'col-required' }} />{t('regcols.required')}</label>
      <p className="-mt-2 text-xs text-mute">{t('regcols.required_note')}</p>

      {isList && (
        <fieldset className="space-y-2 rounded border border-line p-3" data-testid="col-list-box">
          <legend className="px-1 text-sm font-semibold">{t('regcols.list_legend')}</legend>
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-1"><PlainInput type="radio" code="list_existing" value={!newList ? 'true' : ''} onChange={() => setNewList(false)} extra={{ testid: 'col-list-existing', name: 'col-list-mode' }} />{t('regcols.list_existing')}</label>
            <label className="flex items-center gap-1"><PlainInput type="radio" code="list_new" value={newList ? 'true' : ''} onChange={() => setNewList(true)} extra={{ testid: 'col-list-new', name: 'col-list-mode' }} />{t('regcols.list_new')}</label>
          </div>
          {!newList
            ? <PlainInput type="list" code="catalogue" value={catalogue} onChange={setCatalogue} extra={{ testid: 'col-list-pick', className: 'input', 'aria-label': t('regcols.list_existing') }} options={[{ value: '', label: t('regcols.list_pick') }, ...(lists.data ?? []).map((c) => ({ value: c.code, label: (i18n.language === 'ar' && c.name_ar) || c.name_en }))]} />
            : <>
                <PlainInput type="text" code="list_name" value={listName} onChange={setListName} extra={{ testid: 'col-list-name', className: 'input', 'aria-label': t('regcols.list_name'), placeholder: t('regcols.list_name') }} />
                <PlainInput type="longtext" code="list_values" value={listValues} onChange={setListValues} extra={{ testid: 'col-list-values', className: 'input min-h-20', 'aria-label': t('regcols.list_values'), placeholder: t('regcols.list_values') }} />
                <p className="text-xs text-mute">{t('regcols.list_values_note', { count: valueList.length })}</p>
              </>}
        </fieldset>
      )}

      {type === 'computed' && (
        <fieldset className="grid gap-2 rounded border border-line p-3 sm:grid-cols-3" data-testid="col-formula-box">
          <legend className="px-1 text-sm font-semibold">{t('regcols.formula')}</legend>
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><PlainInput type="yes_no" code="expr_switch" value={exprMode ? 'true' : ''} onChange={(v) => setExprMode(v === 'true')} extra={{ testid: 'col-formula-expr-switch' }} />{t('regcols.formula_expr_switch')}</label>
          {exprMode && <>
            <PlainInput type="text" code="expr" value={exprText} onChange={setExprText} extra={{ testid: 'col-formula-expr', className: 'input mono sm:col-span-3', dir: 'ltr', 'aria-label': t('regcols.formula_expr'), placeholder: '(price*qty)-discount' }} />
            <p className={`text-xs sm:col-span-3 ${parsed && !parsed.ok && parsed.error !== 'empty' ? 'text-lateInk' : 'text-mute'}`} role={parsed && !parsed.ok && parsed.error !== 'empty' ? 'alert' : undefined} data-testid="col-formula-expr-note">
              {parsed && !parsed.ok && parsed.error !== 'empty' ? t(`regcols.formula_err_${parsed.error}`, { name: parsed.detail ?? '' }) : t('regcols.formula_expr_help', { codes: numCodes.join(', ') })}
            </p>
          </>}
          {!exprMode && <>
          <PlainInput type="list" code="op" value={op} onChange={(v) => { setOp(v as typeof op); setFa(''); setFb(''); }} extra={{ testid: 'col-formula-op', className: 'input', 'aria-label': t('regcols.formula_op') }} options={FORMULA_OPS.map((o) => ({ value: o, label: t(`regcols.op_${o}`) }))} />
          <PlainInput type="list" code="a" value={fa} onChange={setFa} extra={{ testid: 'col-formula-a', className: 'input', 'aria-label': t('regcols.formula_a') }} options={[{ value: '', label: t('regcols.formula_a') }, ...pickA.map((c) => ({ value: c.code, label: c.label_en }))]} />
          <PlainInput type="list" code="b" value={fb} onChange={setFb} extra={{ testid: 'col-formula-b', className: 'input', 'aria-label': t('regcols.formula_b') }} options={[{ value: '', label: t('regcols.formula_b') }, ...pickA.map((c) => ({ value: c.code, label: c.label_en }))]} />
          </>}
          <p className="text-xs text-mute sm:col-span-3">{t('regcols.computed_note')}</p>
        </fieldset>
      )}
      {type === 'currency' && (
        <div><label className="text-sm font-semibold" htmlFor="col-currency">{t('regcols.currency_code')}</label>
          <PlainInput type="text" code="currency" value={cur} onChange={(v) => setCur(v.toUpperCase())} extra={{ id: 'col-currency', testid: 'col-currency', className: 'input mt-1 mono w-32', dir: 'ltr', maxLength: 3, placeholder: 'USD' }} />
          <p className="text-xs text-mute">{t('regcols.currency_note')}</p></div>
      )}
      {type === 'auto_number' && (
        <fieldset className="grid gap-2 rounded border border-line p-3 sm:grid-cols-4" data-testid="col-autonum-box">
          <legend className="px-1 text-sm font-semibold">{t('regcols.autonum')}</legend>
          <label className="text-sm">{t('regcols.autonum_prefix')}<PlainInput type="text" code="prefix" value={an.prefix} onChange={(v) => setAn({ ...an, prefix: v })} extra={{ testid: 'col-autonum-prefix', className: 'input mt-1 mono', dir: 'ltr', maxLength: 12 }} /></label>
          <label className="text-sm">{t('regcols.autonum_pad')}<PlainInput type="number" code="pad" value={String(an.pad)} onChange={(v) => setAn({ ...an, pad: Number(v) })} extra={{ testid: 'col-autonum-pad', className: 'input mt-1', min: 1, max: 10 }} /></label>
          <label className="text-sm">{t('regcols.autonum_start')}<PlainInput type="number" code="start" value={String(an.start)} onChange={(v) => setAn({ ...an, start: Number(v) })} extra={{ testid: 'col-autonum-start', className: 'input mt-1', min: 1 }} /></label>
          <label className="flex items-center gap-2 pt-6 text-sm"><PlainInput type="yes_no" code="yearly" value={an.yearly ? 'true' : ''} onChange={(v) => setAn({ ...an, yearly: v === 'true' })} extra={{ testid: 'col-autonum-yearly' }} />{t('regcols.autonum_yearly')}</label>
          <p className="text-xs text-mute sm:col-span-4" data-testid="col-autonum-preview">{t('regcols.autonum_preview', { example: `${an.prefix}${an.yearly ? `${new Date().getFullYear()}-` : ''}${String(an.start).padStart(an.pad, '0')}` })}</p>
        </fieldset>
      )}
      {type === 'document' && <p className="text-sm text-mute" data-testid="col-document-note">{t('regcols.document_note')}</p>}

      <fieldset className="rounded border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t('regcols.visibility')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {(['in_list', 'in_filter', 'in_template', 'in_export'] as const).map((k) => <label key={k} className="flex items-center gap-1"><PlainInput type="yes_no" code={k} value={vis[k] ? 'true' : ''} onChange={() => flip(k)} extra={{ testid: `col-${k}` }} />{t(`regcols.${k}`)}</label>)}
        </div>
      </fieldset>

      {typeChanged && (
        <div className="space-y-2 rounded border border-line bg-card2 p-3" data-testid="col-conversion" aria-live="polite">
          <p className="font-semibold">{t('regcols.conv_title', { from: typeLabel(column!.type), to: typeLabel(type) })}</p>
          {impact.isLoading && <p className="text-mute">{t('common.loading')}</p>}
          {conv && (conv.failed ?? 0) === 0 && <>
            <p data-testid="col-conv-ok">{t('regcols.conv_ok', { count: conv.convertible ?? 0 })}</p>
            {(conv.rewritten ?? 0) > 0 && <label className="flex items-center gap-2 text-sm"><PlainInput type="yes_no" code="conv_confirm" value={confirm ? 'true' : ''} onChange={(v) => setConfirm(v === 'true')} extra={{ testid: 'col-conv-confirm' }} />{t('regcols.conv_confirm', { count: conv.rewritten ?? 0 })}</label>}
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
