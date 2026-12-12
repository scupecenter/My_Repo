import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReactElement } from 'react';
import { usePicker } from '@/api/sites';
import type { RegisterField } from '@/api/types';
import { DATE_MAX, DATE_MIN } from '@/lib/registerForms';
import { ChildListInput, FileFieldInput, MultiSiteInput, MultiUserInput, type FieldCtx } from './RegisterFieldTypes';
import { DateInput } from '@/components/DateInput';
import { insertMention, mentionQuery } from '@/lib/x';
import { ScanButton } from './ScanButton';

/** E1: the one field-type library. Each contract field type has one input here and one read-only text (showValue); the register drawer, the grid cell editor, bulk set and the column settings all render through it. A new type is added in this file only. */
export type InputProps = { field: RegisterField; value: unknown; onChange: (v: unknown) => void; ctx?: FieldCtx; id: string; ro?: boolean; common: Record<string, unknown>; t: ReturnType<typeof useTranslation>['t']; i18n: ReturnType<typeof useTranslation>['i18n'] };

export type Person = { id: string; display_name: string; employee_id?: string | null };

function UserField({ id, value, onChange, disabled }: { id: string; value: Person | null; onChange: (v: Person | null) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const res = usePicker(q);
  if (value) return (
    <span className="flex items-center gap-2" data-testid={`${id}-chosen`}><span className="chip bg-openBg text-openInk">{value.display_name}{value.employee_id && <span className="mono ms-1 text-xs">{value.employee_id}</span>}</span>
      {!disabled && <button type="button" className="btn px-2 py-0.5 text-xs" onClick={() => onChange(null)}>{t('common.clear')}</button>}</span>
  );
  return (
    <div className="relative">
      <input id={id} data-testid={id} className="input" placeholder={t('picker.search')} value={q} disabled={disabled} onChange={(e) => setQ(e.target.value)} />
      {q.trim().length >= 2 && (
        <ul className="card absolute inset-x-0 z-10 mt-1 max-h-48 overflow-y-auto text-sm">
          {(res.data ?? []).map((u) => <li key={u.id}><button type="button" className="w-full p-2 text-start hover:bg-hover" onClick={() => { onChange({ id: u.id, display_name: u.display_name, employee_id: u.employee_id }); setQ(''); }}>{u.display_name} <span className="mono text-xs text-mute">{u.employee_id}</span></button></li>)}
          {res.isSuccess && !res.data.length && <li className="p-2 text-mute">{t('picker.none')}</li>}
        </ul>
      )}
    </div>
  );
}


const FIELD_INPUTS: Record<string, (p: InputProps) => ReactElement> = {
  date: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <DateInput className="input mono" min={DATE_MIN} max={DATE_MAX} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  },
  number: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <input type="number" className="input mono" value={(value as number | string) ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} {...common} />;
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


/** E12: a note field is long text where typing `@` offers colleagues; the chosen one becomes the `@1234` token the server notifies. */
function NoteInput({ id, value, onChange, disabled, invalid, label }: { id: string; value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean; label: string }) {
  const { t } = useTranslation();
  const q = mentionQuery(value);
  const found = usePicker(q ?? '');
  const options = q !== null && q.length >= 2 ? (found.data ?? []).filter((u) => !!u.employee_id).slice(0, 6) : [];
  return (
    <div className="relative">
      <textarea id={id} data-testid={id} className="input min-h-24" aria-label={label} aria-invalid={invalid || undefined} aria-autocomplete="list" aria-expanded={options.length > 0} placeholder={t('mention.placeholder')} disabled={disabled} value={value}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && options.length) { e.stopPropagation(); onChange(value.replace(/@[^\s@()]*$/, '')); } }} />
      {options.length > 0 && (
        <ul role="listbox" aria-label={t('mention.people')} data-testid={`${id}-mentions`} className="card absolute inset-x-0 z-10 mt-1 max-h-48 overflow-y-auto p-1">
          {options.map((u) => (
            <li key={u.id}>
              <button type="button" role="option" aria-selected={false} data-testid={`${id}-opt-${u.employee_id}`} className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-start text-sm hover:bg-hover" onClick={() => onChange(insertMention(value, u.employee_id ?? ''))}>
                <span>{u.display_name}</span><span className="mono text-xs text-mute">@{u.employee_id}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const fieldInputFor = (type: string) => FIELD_INPUTS[type] ?? TEXT_INPUT;
export const FIELD_TYPE_CODES = Object.keys(FIELD_INPUTS);


/** One input for one register field, from its contract type. `has_expiry` and other yes/no fields are switches (Q63c). */
export function FieldInput({ field, value, onChange, disabled, invalid, ctx }: { field: RegisterField; value: unknown; onChange: (v: unknown) => void; disabled?: boolean; invalid?: boolean; ctx?: FieldCtx }) {
  const { t, i18n } = useTranslation();
  const id = `reg-field-${field.code}`;
  const ro = disabled || field.read_only;
  const common = { id, 'data-testid': id, disabled: ro, 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? `${id}-error` : undefined };
  if (field.format === 'note') return <NoteInput id={id} label={((i18n.language === 'ar' && field.label_ar) || field.label_en) ?? ''} value={(value as string) ?? ''} onChange={onChange} disabled={ro} invalid={invalid} />;
  return fieldInputFor(field.type)({ field, value, onChange, ctx, id, ro, common, t, i18n });
}
