import { useTranslation } from 'react-i18next';
import type { ReactElement } from 'react';
import { EntitySearch, usePeopleSearch } from './EntityPicker';
import type { RegisterField } from '@/api/types';
import { DATE_MAX, DATE_MIN } from '@/lib/registerForms';
import { ChildListInput, FileFieldInput, MultiSiteInput, MultiUserInput, type FieldCtx } from './RegisterFieldTypes';
import { DateInput } from '@/components/DateInput';
import { ScanButton } from './ScanButton';

/** E1: the one field-type library. Each contract field type has one input here and one read-only text (showValue); the register drawer, the grid cell editor, bulk set and the column settings all render through it. A new type is added in this file only. */
export type InputProps = { field: RegisterField; value: unknown; onChange: (v: unknown) => void; ctx?: FieldCtx; id: string; ro?: boolean; common: Record<string, unknown>; t: ReturnType<typeof useTranslation>['t']; i18n: ReturnType<typeof useTranslation>['i18n'] };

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
  long_text: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <textarea className="input min-h-20" rows={3} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  },
  email: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <input type="email" dir="ltr" className="input" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  },
  phone: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <input type="tel" dir="ltr" className="input" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  },
  link: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <input type="url" dir="ltr" className="input" placeholder="https://" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  },
  datetime: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <input type="datetime-local" className="input mono" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  },
  currency: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <input type="number" step="0.01" className="input mono" value={(value as number | string) ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} {...common} />;
  },
  percentage: (p: InputProps) => {
    const { value, onChange, common } = p;
    return <input type="number" min={0} max={100} className="input mono" value={(value as number | string) ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} {...common} />;
  },
  computed: (p: InputProps) => {
    const { value, id, common } = p;
    // filled by the server, never typed
    return <input className="input mono" readOnly disabled value={(value as string | number) ?? ''} data-testid={id} aria-describedby={common['aria-describedby'] as string | undefined} />;
  },
  auto_number: (p: InputProps) => {
    const { value, id, common } = p;
    // filled by the server, never typed
    return <input className="input mono" readOnly disabled value={(value as string | number) ?? ''} data-testid={id} aria-describedby={common['aria-describedby'] as string | undefined} />;
  },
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

export const fieldInputFor = (type: string) => FIELD_INPUTS[type] ?? TEXT_INPUT;
export const FIELD_TYPE_CODES = Object.keys(FIELD_INPUTS);


/** One input for one register field, from its contract type. `has_expiry` and other yes/no fields are switches (Q63c). */
export function FieldInput({ field, value, onChange, disabled, invalid, ctx }: { field: RegisterField; value: unknown; onChange: (v: unknown) => void; disabled?: boolean; invalid?: boolean; ctx?: FieldCtx }) {
  const { t, i18n } = useTranslation();
  const id = `reg-field-${field.code}`;
  const ro = disabled || field.read_only;
  const common = { id, 'data-testid': id, disabled: ro, 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? `${id}-error` : undefined };
  return fieldInputFor(field.type)({ field, value, onChange, ctx, id, ro, common, t, i18n });
}
