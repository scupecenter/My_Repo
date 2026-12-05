import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { usePicker } from '@/api/sites';
import type { Page, RegisterField, SiteListItem } from '@/api/types';
import { DATE_MAX, DATE_MIN, type FieldIssue } from '@/lib/registerForms';
import { ChildListInput, FileFieldInput, MultiSiteInput, MultiUserInput, showTyped, type FieldCtx } from './RegisterFieldTypes';
import { DateInput } from '@/components/DateInput';
import { insertMention, mentionQuery } from '@/lib/x';
import { ScanButton } from './ScanButton';

export const fieldLabel = (f: RegisterField, lang: string) => (lang === 'ar' && f.label_ar) || f.label_en;

/** Plain sentence for one field problem (client check or server 422). */
export function issueText(t: ReturnType<typeof useTranslation>['t'], label: string, i: FieldIssue, other?: (code: string) => string) {
  return t(`regErrors.${i.code}`, { field: label, other: other?.(i.params?.other ?? '') ?? '', min: i.params?.min, max: i.params?.max, defaultValue: i.message || t('regErrors.invalid', { field: label }) });
}

type Person = { id: string; display_name: string; employee_id?: string | null };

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


/** E12: a note field is long text where typing `@` offers colleagues; the chosen one becomes the `@1234` token the server notifies. */
export function NoteInput({ id, value, onChange, disabled, invalid, label }: { id: string; value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean; label: string }) {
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

/** One input for one register field, from its contract type. `has_expiry` and other yes/no fields are switches (Q63c). */
export function FieldInput({ field, value, onChange, disabled, invalid, ctx }: { field: RegisterField; value: unknown; onChange: (v: unknown) => void; disabled?: boolean; invalid?: boolean; ctx?: FieldCtx }) {
  const { t, i18n } = useTranslation();
  const id = `reg-field-${field.code}`;
  const ro = disabled || field.read_only;
  const common = { id, 'data-testid': id, disabled: ro, 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? `${id}-error` : undefined };
  switch (field.type) {
    case 'date':
      return <DateInput className="input mono" min={DATE_MIN} max={DATE_MAX} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
    case 'number':
      return <input type="number" className="input mono" value={(value as number | string) ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} {...common} />;
    case 'yes_no':
      return (
        <label className="flex items-center gap-2">
          <input type="checkbox" role="switch" checked={value === true} onChange={(e) => onChange(e.target.checked)} {...common} />
          <span className="text-sm">{value === true ? t('common.yes') : t('common.no')}</span>
        </label>
      );
    case 'list':
    case 'external_party':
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
    case 'user':
      return <UserField id={id} value={(value as Person | null) ?? null} onChange={onChange} disabled={ro} />;
    case 'multi_user':
      return <MultiUserInput id={id} value={value} onChange={onChange} ctx={ctx} disabled={ro} />;
    case 'multi_site':
      return <MultiSiteInput id={id} value={value} onChange={onChange} ctx={ctx} disabled={ro} />;
    case 'file':
      return <FileFieldInput id={id} value={value} onChange={onChange} ctx={ctx} disabled={ro} />;
    case 'child_list':
      return <ChildListInput field={field} value={value} onChange={onChange} ctx={ctx} disabled={ro} />;
    case 'multi_list': {
      const cur = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-2" data-testid={id}>
          {(field.options ?? []).map((o) => (
            <label key={o.value} className="flex items-center gap-1 text-sm"><input type="checkbox" disabled={ro} checked={cur.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value))} />{(i18n.language === 'ar' && o.label_ar) || o.label_en}</label>
          ))}
        </div>
      );
    }
    case 'warehouse_item':
      // the item code; the server keeps the item's id (RegisterRecord.refs gives the name back)
      return <input className="input mono" placeholder={t('fieldTypes.item_code')} value={typeof value === 'string' ? (ctx?.refs?.warehouse_items?.[value]?.item_code ?? value) : ''} onChange={(e) => onChange(e.target.value)} {...common} />;
    default:
      if (field.format === 'note') return <NoteInput id={id} label={fieldLabel(field, i18n.language)} value={(value as string) ?? ''} onChange={onChange} disabled={ro} invalid={invalid} />;
      if (field.scan && !ro) {
        return (
          <div className="flex items-center gap-2">
            <input className="input flex-1" dir="ltr" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />
            <ScanButton testId={`${id}-scan`} onScan={(v) => onChange(v)} />
          </div>
        );
      }
      return <input className="input" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} {...common} />;
  }
}

/** Read-only text of a value (list label, yes/no, person name). */
export function showValue(f: RegisterField, v: unknown, lang: string, t: ReturnType<typeof useTranslation>['t'], ctx?: FieldCtx): string {
  if (v === undefined || v === null || v === '') return '—';
  const typed = showTyped(f, v, lang, t, ctx);
  if (typed !== null) return typed;
  if (f.code === 'risk_level' && typeof v === 'string') return t(`registers.risk_level_${v}`, { defaultValue: v });
  if (f.type === 'yes_no') return v ? t('common.yes') : t('common.no');
  if (f.type === 'user') return typeof v === 'string' ? (ctx?.refs?.users?.[v]?.display_name ?? v) : ((v as Person).display_name ?? '—');
  if (f.type === 'list' || f.type === 'external_party') { const o = f.options?.find((x) => x.value === v); return o ? ((lang === 'ar' && o.label_ar) || o.label_en) : String(v); }
  return String(v);
}

/**
 * Sites named by their code inside a register field (item 12): the value stays the text the field always held (a site code, or a list of codes joined by ", "),
 * so the data, the rules and the exports do not change; only the typing is replaced by a search of the Site Register. `naOption` adds "N/A" for the fields that accept it.
 */
export function SiteCodeField({ id, value, onChange, multi, naOption, selfCode, disabled, invalid }: {
  id: string; value: unknown; onChange: (v: string | null) => void; multi?: boolean; naOption?: boolean; selfCode?: string | null; disabled?: boolean; invalid?: boolean;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const codes = (typeof value === 'string' ? value : '').split(/[,;]\s*/).map((c) => c.trim()).filter(Boolean);
  const res = useQuery({ queryKey: ['site-search', q], enabled: q.trim().length >= 2, queryFn: () => api.get<Page<SiteListItem>>('/sites', { query: { q: q.trim(), limit: 8 } }) });
  const set = (next: string[]) => onChange(next.length ? next.join(', ') : null);
  const full = !multi && codes.length > 0;
  return (
    <div className="relative" data-testid={`${id}-sitecodes`}>
      {codes.length > 0 && (
        <span className="flex flex-wrap items-center gap-1">
          {codes.map((c) => (
            <span key={c} className="chip bg-openBg text-openInk" data-testid={`${id}-chosen-${c}`}><b className="mono">{c}</b>
              {!disabled && <button type="button" className="ms-1 text-xs" aria-label={t('common.clear')} data-testid={`${id}-remove-${c}`} onClick={() => set(codes.filter((x) => x !== c))}>×</button>}</span>
          ))}
        </span>
      )}
      {!disabled && !full && (
        <>
          <input id={id} data-testid={id} className="input mt-1" aria-invalid={invalid || undefined} placeholder={t('registers.site_search')} value={q} onChange={(e) => setQ(e.target.value)} />
          {naOption && !multi && <button type="button" className="btn mt-1 px-2 py-0.5 text-xs" data-testid={`${id}-na`} onClick={() => onChange('N/A')}>N/A</button>}
          {q.trim().length >= 2 && (
            <ul className="card absolute inset-x-0 z-10 mt-1 max-h-48 overflow-y-auto text-sm" data-testid={`${id}-results`}>
              {(res.data?.items ?? []).filter((s) => s.site_code !== selfCode && !codes.includes(s.site_code)).map((s) => (
                <li key={s.id}><button type="button" data-testid={`${id}-opt-${s.site_code}`} className="w-full p-2 text-start hover:bg-hover" onClick={() => { set(multi ? [...codes, s.site_code] : [s.site_code]); setQ(''); }}><b className="mono">{s.site_code}</b> <span className="text-mute">{s.name}</span></button></li>
              ))}
              {res.isSuccess && !res.data.items.length && <li className="p-2 text-mute">{t('picker.none')}</li>}
            </ul>
          )}
        </>
      )}
      {disabled && codes.length === 0 && <span>—</span>}
    </div>
  );
}

/** Site chooser: search the Site Register by code or name (V1: the site must exist). */
export function SitePicker({ value, onChange, disabled, invalid }: { value: { id: string; code: string } | null; onChange: (s: { id: string; code: string; region_id: number } | null) => void; disabled?: boolean; invalid?: boolean }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const res = useQuery({ queryKey: ['site-search', q], enabled: q.trim().length >= 2, queryFn: () => api.get<Page<SiteListItem>>('/sites', { query: { q: q.trim(), limit: 8 } }) });
  if (value) return (
    <span className="flex items-center gap-2" data-testid="reg-site-chosen"><b className="mono">{value.code}</b>
      {!disabled && <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="reg-site-clear" onClick={() => onChange(null)}>{t('common.clear')}</button>}</span>
  );
  return (
    <div className="relative">
      <input data-testid="reg-site-search" id="reg-site" className="input" aria-invalid={invalid || undefined} aria-describedby={invalid ? 'reg-site-error' : undefined} placeholder={t('registers.site_search')} value={q} onChange={(e) => setQ(e.target.value)} />
      {q.trim().length >= 2 && (
        <ul className="card absolute inset-x-0 z-10 mt-1 max-h-48 overflow-y-auto text-sm" data-testid="reg-site-results">
          {(res.data?.items ?? []).map((s) => <li key={s.id}><button type="button" data-testid={`reg-site-opt-${s.site_code}`} className="w-full p-2 text-start hover:bg-hover" onClick={() => { onChange({ id: s.id, code: s.site_code, region_id: s.region_id }); setQ(''); }}><b className="mono">{s.site_code}</b> {s.name}</button></li>)}
          {res.isSuccess && !res.data.items.length && <li className="p-2 text-mute">{t('picker.none')}</li>}
        </ul>
      )}
    </div>
  );
}
