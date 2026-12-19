import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SEARCH_GROUP_ORDER, useUnifiedGroup, useUnifiedOverview, type SearchGroup, type SearchHit, type SearchType } from '@/api/search';
import { regionChoice, useRegions } from '@/api/sites';
import { Highlighted } from '@/components/CommandPalette';
import { SavedViews } from '@/components/SavedViews';
import { ErrorState, LoadingSkeleton } from '@/components/States';

const RECENT_KEY = 'pmis.unified-query.recent';
const readRecent = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 8) : []; } catch { return []; }
};

const csvCell = (v: string) => `"${v.replace(/"/g, '""')}"`;
/** The loaded hits as CSV (group, title, detail, link). A cell that starts with = + - @ is prefixed so a spreadsheet never runs it as a formula. */
export function hitsCsv(rows: { group: string; hit: SearchHit }[], origin: string): string {
  const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
  const lines = rows.map(({ group, hit }) => [group, safe(hit.title), safe(hit.subtitle ?? ''), `${origin}${hit.href}`].map(csvCell).join(','));
  return ['\ufeff' + ['group', 'title', 'detail', 'link'].map(csvCell).join(','), ...lines].join('\r\n');
}

function Hit({ hit, type, snippets }: { hit: SearchHit; type: SearchType; snippets: boolean }) {
  return (
    <li data-testid={`uq-hit-${type}-${hit.id}`}>
      <Link to={hit.href} className="block rounded-md p-2 hover:bg-hover">
        <span className="block font-semibold"><Highlighted text={hit.title} ranges={hit.match_ranges} /></span>
        {hit.subtitle && <span className="block text-xs text-mute">{hit.subtitle}</span>}
        {snippets && hit.snippet && <span className="block text-xs italic text-mute">{hit.snippet}</span>}
      </Link>
    </li>
  );
}

/**
 * Unified query (FT2-15, contract 0.15.8602): one screen over the same global search as Ctrl+K, with room to work. Type a text, narrow it to one or more kinds
 * of record and one region, open a kind to read all of its hits page by page, and export what is loaded as CSV. Visibility is decided per group by the
 * server exactly as in the palette, so a person never sees a record the lists would hide. Saved queries are the server saved views of screen
 * `unified-query` (save, list, run, update, deactivate, share by audience, default, pin): the database decides who reads or shares one
 * (views.share scope, module `my_work` for a shared reader, region scope of a shared region filter) and audits every change. Recent texts stay local.
 */
export function UnifiedQuery() {
  const { t, i18n } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const q = (sp.get('q') ?? '').trim();
  const region = sp.get('region') ?? '';
  const open = (sp.get('open') ?? '') as SearchType | '';
  const kinds = (sp.get('types') ?? '').split(',').filter((x): x is SearchType => (SEARCH_GROUP_ORDER as string[]).includes(x));
  const [typed, setTyped] = useState(q);
  const [recent, setRecent] = useState<string[]>(readRecent);
  const regions = useRegions();
  const over = useUnifiedOverview(q, region);
  const pageSize = over.data?.page_size ?? 25;
  const group = useUnifiedGroup(q, open, region, pageSize);
  const [seenQ, setSeenQ] = useState(q);
  if (seenQ !== q) { setSeenQ(q); setTyped(q); }

  const set = (patch: Record<string, string | null>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  const run = (text: string) => {
    const x = text.trim();
    set({ q: x || null, open: null });
    if (x.length >= 2) { const next = [x, ...readRecent().filter((r) => r !== x)].slice(0, 8); localStorage.setItem(RECENT_KEY, JSON.stringify(next)); setRecent(next); }
  };
  const toggle = (k: SearchType) => set({ types: (kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k]).join(',') || null, open: null });

  const groups: SearchGroup[] = (over.data?.groups ?? []).filter((g) => kinds.length === 0 || kinds.includes(g.type));
  const shown = open ? [] : groups;
  const loaded = (open ? (group.data?.pages ?? []).flatMap((pg) => pg.groups.flatMap((g) => g.items.map((hit) => ({ group: g.type, hit })))) : groups.flatMap((g) => g.items.map((hit) => ({ group: g.type, hit }))));
  const snippets = over.data?.show_snippets !== false;

  const exportCsv = () => {
    const blob = new Blob([hitsCsv(loaded.map((r) => ({ group: t(`palette.group.${r.group}`), hit: r.hit })), window.location.origin)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `query-${q.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 40) || 'results'}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const total = groups.reduce((n, g) => n + g.total, 0);
  return (
    <div className="space-y-4" data-testid="page-unified-query">
      <header>
        <h1 className="text-xl font-bold">{t('unifiedQuery.title')}</h1>
        <p className="text-sm text-mute">{t('unifiedQuery.note')}</p>
      </header>
      <SavedViews screen="unified-query" value={{ q, region_id: region, types: kinds.join(',') }} empty={{ q: '', region_id: '', types: '' }}
        onApply={(v: { q?: unknown; region_id?: unknown; types?: unknown }) => set({
          q: typeof v.q === 'string' && v.q.trim() ? v.q.trim().slice(0, 100) : null,
          region: typeof v.region_id === 'string' && /^\d{1,3}$/.test(v.region_id) ? v.region_id : null,
          types: typeof v.types === 'string' ? v.types.split(',').filter((x) => (SEARCH_GROUP_ORDER as string[]).includes(x)).join(',') || null : null,
          open: null,
        })} />
      <form className="card flex flex-wrap items-end gap-3 p-3" onSubmit={(e) => { e.preventDefault(); run(typed); }} role="search">
        <label className="block min-w-0 grow basis-60 text-sm">
          <span className="font-semibold">{t('unifiedQuery.text')}</span>
          <input className="input mt-1 w-full" data-testid="uq-input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('unifiedQuery.placeholder')} maxLength={100} />
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t('unifiedQuery.region')}</span>
          <select className="input mt-1 block" data-testid="uq-region" value={region} onChange={(e) => set({ region: e.target.value || null, open: null })}>
            <option value="">{t('unifiedQuery.all_regions')}</option>
            {(regions.data ?? []).map((r) => { const [id, label] = regionChoice(r, i18n.language === 'ar', t); return <option key={id} value={String(id)}>{label}</option>; })}
          </select>
        </label>
        <button type="submit" className="btn-primary" data-testid="uq-run">{t('unifiedQuery.run')}</button>
      </form>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('unifiedQuery.kinds')} data-testid="uq-kinds">
        {SEARCH_GROUP_ORDER.map((k) => (
          <button key={k} type="button" aria-pressed={kinds.includes(k)} data-testid={`uq-kind-${k}`} onClick={() => toggle(k)}
            className={`chip ${kinds.includes(k) ? 'bg-accentSoft text-accentText' : ''}`}>{t(`palette.group.${k}`)}</button>
        ))}
      </div>
      {q.length < 2 && recent.length > 0 && (
        <div className="text-sm" data-testid="uq-recent"><span className="me-2 text-mute">{t('unifiedQuery.recent')}</span>
          {recent.map((r) => <button key={r} type="button" className="chip me-1" onClick={() => run(r)}>{r}</button>)}
        </div>
      )}
      {region && <p className="text-xs text-mute" data-testid="uq-region-note">{t('unifiedQuery.region_note')}</p>}
      {q.length >= 2 && over.isLoading && <LoadingSkeleton rows={4} testid="uq-loading" />}
      {q.length >= 2 && over.isError && <ErrorState onRetry={() => void over.refetch()} testid="uq-error" />}
      {q.length >= 2 && over.data && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span role="status" data-testid="uq-total">{t('unifiedQuery.total', { count: total })}</span>
            {open && <button type="button" className="btn text-xs" data-testid="uq-back" onClick={() => set({ open: null })}>{t('unifiedQuery.back')}</button>}
            <button type="button" className="btn ms-auto text-xs" data-testid="uq-export" disabled={loaded.length === 0} onClick={exportCsv}>{t('unifiedQuery.export', { count: loaded.length })}</button>
          </div>
          {shown.map((g) => (
            <section key={g.type} className="card p-3" data-testid={`uq-group-${g.type}`}>
              <h2 className="flex items-center gap-2 font-bold">{t(`palette.group.${g.type}`)} <span className="mono text-sm font-normal text-mute">{g.total}</span>
                {g.fuzzy && <span className="chip bg-waitBg text-waitInk">{t('palette.fuzzy')}</span>}</h2>
              <ul>{g.items.map((h) => <Hit key={h.id} hit={h} type={g.type} snippets={snippets} />)}</ul>
              {g.truncated && <button type="button" className="btn mt-2 text-sm" data-testid={`uq-open-${g.type}`} onClick={() => set({ open: g.type })}>{t('unifiedQuery.show_all', { count: g.total })}</button>}
            </section>
          ))}
          {open && (
            <section className="card p-3" data-testid={`uq-group-${open}`}>
              <h2 className="font-bold">{t(`palette.group.${open}`)}</h2>
              {group.isLoading && <LoadingSkeleton rows={4} testid="uq-group-loading" />}
              <ul>{(group.data?.pages ?? []).flatMap((pg) => pg.groups.flatMap((g) => g.items.map((h) => <Hit key={h.id} hit={h} type={g.type} snippets={snippets} />)))}</ul>
              {group.hasNextPage && <button type="button" className="btn mt-2 text-sm" data-testid="uq-more" disabled={group.isFetchingNextPage} onClick={() => void group.fetchNextPage()}>{t('unifiedQuery.more')}</button>}
            </section>
          )}
          {!open && groups.length === 0 && <p className="card p-4 text-mute" data-testid="uq-empty">{t('unifiedQuery.empty')}</p>}
        </>
      )}
      {q.length < 2 && <p className="text-sm text-mute" data-testid="uq-hint">{t('unifiedQuery.hint')}</p>}
    </div>
  );
}
