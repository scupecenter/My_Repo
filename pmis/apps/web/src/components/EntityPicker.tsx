import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { useContractorCompanies } from '@/api/registers';
import { api } from '@/api/client';
import type { Page, SiteListItem } from '@/api/types';

/**
 * FR-12 (F9): the one search-and-pick box for an entity (a person today; other kinds plug in with their own search hook). Type 2+ characters, pick from
 * the list. It only searches and reports the pick; what happens to the pick (a chip, one value, many) belongs to the screen.
 */
export type EntityHit<D = unknown> = { id: string; label: string; hint?: string | null; key?: string; node?: ReactNode; data?: D };
export type EntitySearchHook<C = never> = (q: string, ctx?: C) => { hits: EntityHit[]; done: boolean };

/** People by name or employee ID (GET /users/picker). */
export const usePeopleSearch: EntitySearchHook = (q) => {
  const r = usePicker(q);
  const hits = useMemo(() => (r.data ?? []).map((u) => ({ id: u.id, label: u.display_name, hint: u.employee_id ?? null, key: u.employee_id ?? u.id, data: u })), [r.data]);
  return { hits, done: r.isSuccess };
};

/** Sites by code or name (GET /sites). The hit carries the whole list item in `data`. */
export const useSiteSearch: EntitySearchHook = (q) => {
  const r = useQuery({ queryKey: ['site-search', q], enabled: q.trim().length >= 2, queryFn: () => api.get<Page<SiteListItem>>('/sites', { query: { q: q.trim(), limit: 8 } }) });
  const hits = useMemo<EntityHit[]>(() => (r.data?.items ?? []).map((s) => ({ id: s.id, label: `${s.site_code} ${s.name}`, key: s.site_code, data: s, node: <><b className="mono">{s.site_code}</b> {s.name}</> })), [r.data]);
  return { hits, done: r.isSuccess };
};

/** Contractor companies by name (GET /registers/contractor-companies, filtered here: the list is short and cached). The hit carries the company in `data`. */
export const useCompanySearch: EntitySearchHook = (q) => {
  const r = useContractorCompanies(true);
  const needle = q.trim().toLowerCase();
  const hits = useMemo<EntityHit[]>(() => (needle.length < 2 ? [] : (r.data ?? []).filter((c) => c.name.toLowerCase().includes(needle))
    .map((c) => ({ id: c.id, label: c.name, hint: c.scopes?.length ? c.scopes.join(', ') : null, key: c.id, data: c }))), [r.data, needle]);
  return { hits, done: r.isSuccess };
};

export function EntitySearch({ id, useSearch, searchCtx, onPick, exclude, ariaLabel, disabled, maxHeight = 'max-h-48', inputTestId, placeholder, optPrefix, resultsTestId, inputClass = 'input', inputProps,
  inline, alwaysList, listLabel, markPicked, blocked, addAll }: {
  id: string; useSearch: EntitySearchHook; searchCtx?: unknown; onPick: (h: EntityHit) => void; exclude?: readonly string[] | ((h: EntityHit) => boolean); ariaLabel?: string; disabled?: boolean; maxHeight?: string;
  /** the input's test id (default: the id); false for none */
  inputTestId?: string | false; placeholder?: string; optPrefix?: string; resultsTestId?: string; inputClass?: string; inputProps?: Record<string, unknown>;
  /** the list sits under the input in the flow (a form field) instead of floating over the page */
  inline?: boolean;
  /** show the list without a typed query (a short fixed list, such as the people eligible for a hand-over) */
  alwaysList?: boolean;
  /** makes the list a listbox with this label and its rows options (screen readers) */
  listLabel?: string;
  /** hits already chosen: shown, but not pickable again */
  markPicked?: readonly string[];
  /** a hit that may not be picked: the reason is shown next to it */
  blocked?: (h: EntityHit) => string | undefined;
  /** one button to pick every pickable hit at once (shown when there are two or more) */
  addAll?: { label: string; testId: string; onAll: (hits: EntityHit[]) => void };
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const res = useSearch(q, searchCtx as never);
  const shown = res.hits.filter((h) => !(typeof exclude === 'function' ? exclude(h) : exclude?.includes(h.id)));
  const pickable = shown.filter((h) => !markPicked?.includes(h.id) && blocked?.(h) === undefined);
  const tid = inputTestId === undefined ? id : inputTestId;
  const open = alwaysList || q.trim().length >= 2;
  const aria = listLabel ? { role: 'listbox' as const, 'aria-label': listLabel } : {};
  return (
    <div className={inline ? undefined : 'relative'}>
      <input id={id} {...(tid ? { 'data-testid': tid } : {})} aria-label={ariaLabel} className={inputClass} placeholder={placeholder ?? t('picker.search')} value={q} disabled={disabled} onChange={(e) => setQ(e.target.value)} {...inputProps} />
      {open && addAll && pickable.length > 1 && (
        <button type="button" className="btn mt-1" data-testid={addAll.testId} onClick={() => { addAll.onAll(pickable); setQ(''); }}>{addAll.label}</button>
      )}
      {open && (
        <ul className={`card ${inline ? 'mt-1' : 'absolute inset-x-0 z-10 mt-1'} ${maxHeight} overflow-y-auto text-sm`} {...aria} {...(resultsTestId ? { 'data-testid': resultsTestId } : {})}>
          {shown.map((h) => {
            const why = blocked?.(h);
            const picked = !!markPicked?.includes(h.id);
            return (
              <li key={h.id}>
                <button type="button" data-testid={`${optPrefix ?? id}-opt-${h.key ?? h.id}`} {...(listLabel ? { role: 'option' as const, 'aria-selected': picked } : {})} disabled={picked || why !== undefined} title={why || undefined}
                  className="w-full p-2 text-start hover:bg-hover disabled:opacity-50" onClick={() => { onPick(h); setQ(''); }}>
                  {h.node ?? <>{h.label}{why ? <span className="ms-2 text-xs text-lateInk">{why}</span> : null}{h.hint ? <> <span className="mono text-xs text-mute">{h.hint}</span></> : null}</>}
                </button>
              </li>
            );
          })}
          {res.done && shown.length === 0 && <li className="p-2 text-mute">{t('picker.none')}</li>}
        </ul>
      )}
    </div>
  );
}
