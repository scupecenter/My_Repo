import { useTranslation } from 'react-i18next';
import type { ReactElement } from 'react';
import { EntitySearch, usePeopleSearch } from './EntityPicker';
import type { KeyboardEvent, ReactElement, Ref } from 'react';
import type { FocusEvent, FocusEventHandler, KeyboardEvent, ReactElement, Ref } from 'react';
import { usePicker } from '@/api/sites';
import type { RegisterField } from '@/api/types';
import { DATE_MAX, DATE_MIN } from '@/lib/registerForms';
import { ChildListInput, FileFieldInput, MultiSiteInput, MultiUserInput, type FieldCtx } from './RegisterFieldTypes';
import { DateInput } from '@/components/DateInput';
import { ScanButton } from './ScanButton';

/** E1: the one field-type library. Each contract field type has one input here and one read-only text (showValue); the register drawer, the grid cell editor, bulk set and the column settings all render through it. A new type is added in this file only. */
export type InputProps = { field: RegisterField; value: unknown; onChange: (v: unknown) => void; ctx?: FieldCtx; id: string; ro?: boolean; common: Record<string, unknown>; raw?: boolean; t: ReturnType<typeof useTranslation>['t']; i18n: ReturnType<typeof useTranslation>['i18n'] };

export type Person = { id: string; display_name: string; employee_id?: string | null };

function UserField({ id, value, onChange, disabled }: { id: string; value: Person | null; onChange: (v: Person | null) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  if (value) return (
    <span className="flex items-center gap-2" data-testid={`${id}-chosen`}><span className="chip bg-openBg text-openInk">{value.display_name}{value.employee_id && <span className="mono ms-1 text-xs">{value.employee_id}</span>}</span>
      {!disabled && <button type="button" className="btn px-2 py-0.5 text-xs" onClick={() => onChange(null)}>{t('common.clear')}</button>}</span>
  );
  return <EntitySearch id={id} useSearch={usePeopleSearch} disabled={disabled} onPick={(h) => onChange({ id: h.id, display_name: h.label, employee_id: h.hint })} />;
}


const FIELD_INPUTS: Record<string, (p: InputProps) => ReactElement> = {
  date: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <DateInput className="input mono" min={DATE_MIN} max={DATE_MAX} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  },
  number: (p: InputProps) => {
    const { value, onChange, common, raw } = p;
    return <input type="number" className="input mono" value={(value as number | string) ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : raw ? e.target.value : Number(e.target.value))} {...common} />;
  },
  yes_no: (p: InputProps) => {
    const { value, onChange, common, t } = p;
    return (
      <label className="flex items-center gap-2">
        <input type="checkbox" role="switch" checked={value === true} onChange={(e) => onChange(e.target.checked)} {...common} />
        <span className="text-sm">{value === true ? t('common.yes') : t('common.no')}</span>
      </label>
    );
  },
  list: (p: InputProps) => {
    const { field, value, onChange, id, common, t, i18n } = p;
    // 0.12.5 (Q104): a list that accepts another value offers its values and lets the person type another one (kept as typed, shown as a warning)
    if (field.list?.allow_other) return (
      <>
        <input className="input" list={`${id}-values`} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />
        <datalist id={`${id}-values`}>{(field.options ?? []).map((o) => <option key={o.value} value={o.value}>{(i18n.language === 'ar' && o.label_ar) || o.label_en}</option>)}</datalist>
      </>
    );
    if (field.options?.length) return (
      <select className="input" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common}>
        <option value="">{t('registers.choose')}</option>
        {field.options.map((o) => <option key={o.value} value={o.value}>{(i18n.language === 'ar' && o.label_ar) || o.label_en}</option>)}
      </select>
    );
    return <input className="input" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  },
  external_party: undefined as unknown as (p: InputProps) => ReactElement,
  user: (p: InputProps) => {
    const { value, onChange, id, ro } = p;
    return <UserField id={id} value={(value as Person | null) ?? null} onChange={onChange} disabled={ro} />;
  },
  multi_user: (p: InputProps) => {
    const { value, onChange, ctx, id, ro } = p;
    return <MultiUserInput id={id} value={value} onChange={onChange} ctx={ctx} disabled={ro} />;
  },
  multi_site: (p: InputProps) => {
    const { value, onChange, ctx, id, ro } = p;
    return <MultiSiteInput id={id} value={value} onChange={onChange} ctx={ctx} disabled={ro} />;
  },
  file: (p: InputProps) => {
    const { value, onChange, ctx, id, ro } = p;
    return <FileFieldInput id={id} value={value} onChange={onChange} ctx={ctx} disabled={ro} />;
  },
  child_list: (p: InputProps) => {
    const { field, value, onChange, ctx, ro } = p;
    return <ChildListInput field={field} value={value} onChange={onChange} ctx={ctx} disabled={ro} />;
  },
  multi_list: (p: InputProps) => {
    const { field, value, onChange, id, ro, i18n } = p;
    const cur = Array.isArray(value) ? (value as string[]) : [];
    return (
      <div className="flex flex-wrap gap-2" data-testid={id}>
        {(field.options ?? []).map((o) => (
          <label key={o.value} className="flex items-center gap-1 text-sm"><input type="checkbox" disabled={ro} checked={cur.includes(o.value)}
            onChange={(e) => onChange(e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value))} />{(i18n.language === 'ar' && o.label_ar) || o.label_en}</label>
        ))}
      </div>
    );
  },
  warehouse_item: (p: InputProps) => {
    const { value, onChange, ctx, common, t } = p;
    // the item code; the server keeps the item's id (RegisterRecord.refs gives the name back)
    return <input className="input mono" placeholder={t('fieldTypes.item_code')} value={typeof value === 'string' ? (ctx?.refs?.warehouse_items?.[value]?.item_code ?? value) : ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  },
};
// fall-through types share the input of the first one
FIELD_INPUTS.external_party = FIELD_INPUTS.list!;
const TEXT_INPUT = (p: InputProps) => {
    const { field, value, onChange, common, id, ro } = p;
    // main: a scannable text field gets a scan button next to the input
    if (field.scan && !ro) return (
      <div className="flex items-center gap-2">
        <input className="input flex-1" dir="ltr" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />
        <ScanButton testId={`${id}-scan`} onScan={(v) => onChange(v)} />
      </div>
    );
    if (field.scan && !ro) {
      return (
        <div className="flex items-center gap-2">
          <input className="input flex-1" dir="ltr" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />
          <ScanButton testId={`${id}-scan`} onScan={(v) => onChange(v)} />
        </div>
      );
    }
    return <input className="input" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  };

export const fieldInputFor = (type: string) => FIELD_INPUTS[type] ?? TEXT_INPUT;
export const FIELD_TYPE_CODES = Object.keys(FIELD_INPUTS);


/** One input for one register field, from its contract type. `has_expiry` and other yes/no fields are switches (Q63c). */
/** R3-1: what a screen may add to the input of one field without leaving the library: its own test id and id, the limits and the hint of the control. Nothing here changes the type or the stored value. */
export type FieldExtra = { id?: string; testid?: string; min?: number | string; max?: number | string; step?: number | string; minLength?: number; maxLength?: number; placeholder?: string; required?: boolean; className?: string; inputMode?: string; dir?: string; 'aria-label'?: string; 'aria-invalid'?: boolean; 'data-input'?: string; autoComplete?: string; accept?: string; tabIndex?: number; name?: string; rows?: number; list?: string; title?: string; 'aria-required'?: boolean; 'aria-describedby'?: string; onKeyDown?: (e: KeyboardEvent) => void;
export type FieldExtra = { id?: string; testid?: string; min?: number | string; max?: number | string; step?: number | string; minLength?: number; maxLength?: number; placeholder?: string; required?: boolean; className?: string; inputMode?: string; dir?: string; 'aria-label'?: string; 'aria-invalid'?: boolean; 'data-input'?: string; autoComplete?: string; accept?: string; tabIndex?: number; name?: string; rows?: number; list?: string; title?: string; 'aria-required'?: boolean; 'aria-describedby'?: string; onKeyDown?: (e: KeyboardEvent) => void; autoFocus?: boolean; readOnly?: boolean; lang?: string; role?: string; onFocus?: (e: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void; onBlur?: (e: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  /** a number control keeps the text as typed (a screen that holds the text, so a half-typed 0.0 is not turned into 0) */
  raw?: boolean };

export function FieldInput({ field, value, onChange, disabled, invalid, ctx, extra }: { field: RegisterField; value: unknown; onChange: (v: unknown) => void; disabled?: boolean; invalid?: boolean; ctx?: FieldCtx; extra?: FieldExtra }) {
  const { t, i18n } = useTranslation();
  const id = extra?.id ?? `reg-field-${field.code}`;
  const ro = disabled || field.read_only;
  const limits: Omit<FieldExtra, 'id' | 'testid'> = { ...extra };
  delete (limits as FieldExtra).id;
  delete (limits as FieldExtra).testid;
  delete (limits as FieldExtra).raw;
  const testid = extra?.testid;
  const common = { id, 'data-testid': testid ?? id, disabled: ro, 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? `${id}-error` : undefined, ...limits };
  return fieldInputFor(field.type)({ field, value, onChange, ctx, id, ro, common, t, i18n, raw: extra?.raw });
}

/** R3-1: the library input of a plain type for a screen that holds its own values (a dialog, an inline form): same input, the screen's own limits and test ids in `extra`. The value is text.
 *  `longtext` (a text area), `yes_no` (a checkbox, the value is 'true' or '') and `list` (the screen's own options, no empty option added) are screen-level kinds: they are not contract field types and the register inputs do not change. */
/** `group` puts the option under an optgroup of that label (options of one group are kept together, in the order given). */
export type PlainOption = { value: string; label: string; testid?: string; title?: string; group?: string };
const optionEl = (o: PlainOption) => <option key={o.value} value={o.value} title={o.title} data-testid={o.testid}>{o.label}</option>;
function PlainOptions({ options }: { options: PlainOption[] }) {
  const groups = [...new Set(options.filter((o) => o.group).map((o) => o.group as string))];
  return <>{options.filter((o) => !o.group).map(optionEl)}{groups.map((g) => <optgroup key={g} label={g}>{options.filter((o) => o.group === g).map(optionEl)}</optgroup>)}</>;
}
type PlainKind = 'text' | 'number' | 'date' | 'longtext' | 'yes_no' | 'list' | 'radio' | 'time' | 'search';
export function PlainInput({ type, code, value, onChange, extra, options, disabled }: { type: PlainKind; code: string; value: string; onChange: (v: string) => void; extra?: FieldExtra; options?: PlainOption[]; disabled?: boolean }) {
  if (type === 'longtext' || type === 'yes_no' || type === 'list' || type === 'radio' || type === 'time' || type === 'search') {
    const e = extra ?? {};
    const attrs = { id: e.id, 'data-testid': e.testid ?? e.id, disabled, required: e.required, dir: e.dir, title: e.title, 'aria-label': e['aria-label'], 'aria-invalid': e['aria-invalid'], 'aria-required': e['aria-required'], 'aria-describedby': e['aria-describedby'], 'data-input': e['data-input'], autoComplete: e.autoComplete, onKeyDown: e.onKeyDown };
    if (type === 'yes_no') return <input type="checkbox" {...attrs} className={e.className} checked={value === 'true'} onChange={(ev) => onChange(ev.target.checked ? 'true' : '')} />;
    if (type === 'radio') return <input type="radio" {...attrs} className={e.className} name={e.name} checked={value === 'true'} onChange={(ev) => { if (ev.target.checked) onChange('true'); }} />;
    if (type === 'list') return <select className={e.className ?? 'input'} {...attrs} value={value} onChange={(ev) => onChange(ev.target.value)}><PlainOptions options={options ?? []} /></select>;
    if (type === 'time' || type === 'search') return <input type={type} className={e.className ?? 'input'} {...attrs} placeholder={e.placeholder} maxLength={e.maxLength} list={e.list} value={value} onChange={(ev) => onChange(ev.target.value)} />;
type PlainKind = 'text' | 'number' | 'date' | 'longtext' | 'yes_no' | 'list' | 'radio' | 'time' | 'search' | 'month' | 'color' | 'range' | 'datetime-local';
export function PlainInput({ type, code, value, onChange, extra, options, disabled }: { type: PlainKind; code: string; value: string; onChange: (v: string) => void; extra?: FieldExtra; options?: PlainOption[]; disabled?: boolean }) {
  if (type === 'longtext' || type === 'yes_no' || type === 'list' || type === 'radio' || type === 'time' || type === 'search' || type === 'month' || type === 'color' || type === 'range' || type === 'datetime-local') {
    const e = extra ?? {};
    const attrs = { id: e.id, 'data-testid': e.testid ?? e.id, disabled, required: e.required, dir: e.dir, title: e.title, 'aria-label': e['aria-label'], 'aria-invalid': e['aria-invalid'], 'aria-required': e['aria-required'], 'aria-describedby': e['aria-describedby'], 'data-input': e['data-input'], autoComplete: e.autoComplete, onKeyDown: e.onKeyDown, autoFocus: e.autoFocus, readOnly: e.readOnly, lang: e.lang, role: e.role, onFocus: e.onFocus, onBlur: e.onBlur };
    if (type === 'yes_no') return <input type="checkbox" {...attrs} className={e.className} checked={value === 'true'} onChange={(ev) => onChange(ev.target.checked ? 'true' : '')} />;
    if (type === 'radio') return <input type="radio" {...attrs} className={e.className} name={e.name} checked={value === 'true'} onChange={(ev) => { if (ev.target.checked) onChange('true'); }} />;
    if (type === 'list') return <select className={e.className ?? 'input'} {...attrs} onFocus={e.onFocus as unknown as FocusEventHandler<HTMLSelectElement> | undefined} onBlur={e.onBlur as unknown as FocusEventHandler<HTMLSelectElement> | undefined} value={value} onChange={(ev) => onChange(ev.target.value)}><PlainOptions options={options ?? []} /></select>;
    if (type === 'time' || type === 'search' || type === 'month' || type === 'color' || type === 'range' || type === 'datetime-local') return <input type={type} className={e.className ?? 'input'} {...attrs} placeholder={e.placeholder} maxLength={e.maxLength} list={e.list} min={e.min} max={e.max} step={e.step} value={value} onChange={(ev) => onChange(ev.target.value)} />;
    return <textarea className={e.className ?? 'input'} {...attrs} rows={e.rows} maxLength={e.maxLength} minLength={e.minLength} placeholder={e.placeholder} value={value} onChange={(ev) => onChange(ev.target.value)} />;
  }
  const field = { code, label_en: code, type } as RegisterField;
  return <FieldInput field={field} value={value} disabled={disabled} onChange={(v) => onChange(v === null || v === undefined ? '' : String(v))} extra={type === 'number' ? { raw: true, ...extra } : extra} />;
}

/** R3-1: the library file control for a screen that holds its own file. `onFile` gets the chosen file (or null) and a reset that clears the control so the same file can be chosen again. */
export function PlainFile({ onFile, extra, disabled, inputRef }: { onFile: (f: File | null, reset: () => void) => void; extra?: FieldExtra; disabled?: boolean; inputRef?: Ref<HTMLInputElement> }) {
  const e = extra ?? {};
  return <input ref={inputRef} type="file" id={e.id} data-testid={e.testid ?? e.id} className={e.className} accept={e.accept} tabIndex={e.tabIndex} disabled={disabled} aria-label={e['aria-label']}
    onChange={(ev) => { const el = ev.target; onFile(el.files?.[0] ?? null, () => { el.value = ''; }); }} />;
}
