import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { api } from '@/api/client';
import type { Page, SiteListItem } from '@/api/types';

/**
 * FR-12 (F9): the one search-and-pick box for an entity (a person today; other kinds plug in with their own search hook). Type 2+ characters, pick from
 * the list. It only searches and reports the pick; what happens to the pick (a chip, one value, many) belongs to the screen.
 */
export type EntityHit<D = unknown> = { id: string; label: string; hint?: string | null; key?: string; node?: ReactNode; data?: D };
export type EntitySearchHook = (q: string) => { hits: EntityHit[]; done: boolean; error?: boolean };

/** People by name or employee ID (GET /users/picker). */
export const usePeopleSearch: EntitySearchHook = (q) => {
  const r = usePicker(q);
  const hits = useMemo(() => (r.data ?? []).map((u) => ({ id: u.id, label: u.display_name, hint: u.employee_id ?? null, key: u.employee_id ?? u.id })), [r.data]);
  return { hits, done: r.isSuccess, error: r.isError };
};

/** Sites by code or name (GET /sites). The hit carries the whole list item in `data`. */
export const useSiteSearch: EntitySearchHook = (q) => {
  const r = useQuery({ queryKey: ['site-search', q], enabled: q.trim().length >= 2, queryFn: () => api.get<Page<SiteListItem>>('/sites', { query: { q: q.trim(), limit: 8 } }) });
  const hits = useMemo<EntityHit[]>(() => (r.data?.items ?? []).map((s) => ({ id: s.id, label: `${s.site_code} ${s.name}`, key: s.site_code, data: s, node: <><b className="mono">{s.site_code}</b> {s.name}</> })), [r.data]);
  return { hits, done: r.isSuccess, error: r.isError };
};

export function EntitySearch({ id, useSearch, onPick, exclude, ariaLabel, disabled, maxHeight = 'max-h-48', inputTestId, placeholder, optPrefix, resultsTestId, inputClass = 'input', inputProps }: {
  id: string; useSearch: EntitySearchHook; onPick: (h: EntityHit) => void; exclude?: readonly string[] | ((h: EntityHit) => boolean); ariaLabel?: string; disabled?: boolean; maxHeight?: string;
  /** the input's test id (default: the id); false for none */
  inputTestId?: string | false; placeholder?: string; optPrefix?: string; resultsTestId?: string; inputClass?: string; inputProps?: Record<string, unknown>;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const res = useSearch(q);
  const shown = res.hits.filter((h) => !(typeof exclude === 'function' ? exclude(h) : exclude?.includes(h.id)));
  const tid = inputTestId === undefined ? id : inputTestId;
  return (
    <div className="relative">
      <input id={id} {...(tid ? { 'data-testid': tid } : {})} aria-label={ariaLabel} className={inputClass} placeholder={placeholder ?? t('picker.search')} value={q} disabled={disabled} onChange={(e) => setQ(e.target.value)} {...inputProps} />
      {q.trim().length >= 2 && (
        <ul className={`card absolute inset-x-0 z-10 mt-1 ${maxHeight} overflow-y-auto text-sm`} {...(resultsTestId ? { 'data-testid': resultsTestId } : {})}>
          {shown.map((h) => (
            <li key={h.id}><button type="button" data-testid={`${optPrefix ?? id}-opt-${h.key ?? h.id}`} className="w-full p-2 text-start hover:bg-hover" onClick={() => { onPick(h); setQ(''); }}>{h.node ?? <>{h.label}{h.hint ? <> <span className="mono text-xs text-mute">{h.hint}</span></> : null}</>}</button></li>
          ))}
          {res.error && <li role="alert" className="p-2 text-mute">{t('picker.error')}</li>}
          {res.done && shown.length === 0 && <li className="p-2 text-mute">{t('picker.none')}</li>}
        </ul>
      )}
    </div>
  );
}
