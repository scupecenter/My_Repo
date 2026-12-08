import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import type { Page, RegisterField, SiteListItem } from '@/api/types';
import type { FieldIssue } from '@/lib/registerForms';
import { baseCurrency, currencyList, fmtMoney } from '@/lib/money';
import { showTyped, type FieldCtx } from './RegisterFieldTypes';
import { type Person } from './fieldTypeLibrary';

export { FieldInput } from './fieldTypeLibrary';

export const fieldLabel = (f: RegisterField, lang: string) => (lang === 'ar' && f.label_ar) || f.label_en;

/** Plain sentence for one field problem (client check or server 422). */
export function issueText(t: ReturnType<typeof useTranslation>['t'], label: string, i: FieldIssue, other?: (code: string) => string) {
  return t(`regErrors.${i.code}`, { field: label, other: other?.(i.params?.other ?? '') ?? '', min: i.params?.min, max: i.params?.max, defaultValue: i.message || t('regErrors.invalid', { field: label }) });
}

/** Read-only text of a value (list label, yes/no, person name). `plain` keeps machine-readable numbers (the CSV export): a currency column stays its raw number there. */
/** 2800: the currency of one amount. A column with `currency_field` takes the code from that column of the same row when it is a listed, active currency; else the fixed code of the column; else the base currency. */
export function rowCurrency(f: { currency?: string | null; currency_field?: string | null }, row?: Record<string, unknown> | null): string | undefined {
  const own = f.currency ?? undefined;
  if (!f.currency_field) return own;
  const raw = row?.[f.currency_field];
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return code && currencyList().some((c) => c.code === code && c.active) ? code : own ?? baseCurrency();
}

export function showValue(f: RegisterField, v: unknown, lang: string, t: ReturnType<typeof useTranslation>['t'], ctx?: FieldCtx, opts?: { plain?: boolean; row?: Record<string, unknown> | null }): string {
  if (v === undefined || v === null || v === '') return '—';
  const typed = showTyped(f, v, lang, t, ctx);
  if (typed !== null) return typed;
  // 0956: a number column that names its currency shows through the shared currency formatter on screen (never in the export, which keeps the raw number)
  if (!opts?.plain && f.type === 'number' && (f.currency || f.currency_field) && typeof v === 'number' && Number.isFinite(v)) return fmtMoney(v, lang, rowCurrency(f, opts?.row));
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
