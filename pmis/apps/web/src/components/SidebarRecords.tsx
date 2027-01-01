import { useQueries } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import type { SiteDetail } from '@/api/types';
import { usePinList } from '@/lib/pins';
import { parseRecPin, parseViewPin, recPinKey } from '@/lib/pinKeys';
import { clearRecentRecords, recordChanged, setRecordPinned, siteSignature, useRecordMemory, type RecRef } from '@/lib/recordMemory';

/**
 * Item 5: pinned and recent records in the sidebar. The dot means "changed since you last had it open". It reads the same site endpoint as the Site page,
 * so a site the person may not see is simply not shown as changed (the request fails and nothing is claimed). Refreshed at most every two minutes.
 */
export function SidebarRecords({ activePath, onNavigate }: { activePath: string; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const mem = useRecordMemory();
  const { pins: pinKeys, setPins, ready } = usePinList();
  // ENG pin item 2: the pins are the profile's (they follow the person to every device); this browser keeps the name and path of what it has seen. A pin this
  // browser has not seen yet shows from the live site read, so it never waits for the person to open it here first.
  const known = new Map([...mem.pins, ...mem.recent].map((r) => [r.id, r] as const));
  const pinned: RecRef[] = pinKeys.flatMap((k) => { const id = parseRecPin(k); return id ? [known.get(id) ?? { kind: 'site' as const, id, code: '', name: '', path: `/sites/${id}` }] : []; });
  // the pins this browser had only locally move into the profile once
  const moved = useRef(false);
  useEffect(() => {
    if (!ready || moved.current) return;
    moved.current = true;
    const add = mem.pins.map((r) => recPinKey(r.id)).filter((k) => !pinKeys.includes(k));
    if (add.length) setPins([...pinKeys, ...add]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once when ready; the loader identity must not retrigger it
  }, [ready]);
  const m = { ...mem, pins: pinned };
  const recent = m.recent.filter((r) => !m.pins.some((p) => p.id === r.id));
  const all = [...m.pins, ...recent];
  const live = useQueries({
    queries: all.map((r) => ({ queryKey: ['site', r.id], queryFn: () => api.get<SiteDetail>(`/sites/${r.id}`), staleTime: 120_000, retry: false })),
  });
  const viewPins = pinKeys.flatMap((k) => { const id = parseViewPin(k); return id ? [{ key: k, id }] : []; });
  const setPinsList = pinKeys.filter((k) => k.startsWith('set.'));
  if (!all.length && !viewPins.length && !setPinsList.length) return null;
  const changed = (r: RecRef, i: number) => {
    const d = live[i]?.data;
    return !!d && !activePath.startsWith(r.path) && recordChanged(m, r.id, siteSignature(d));
  };
  const item = (r0: RecRef, i: number, pinned: boolean) => {
    const d = live[i]?.data;
    const r = pinned && !r0.code && d ? { ...r0, code: d.site_code, name: d.name } : r0;
    const dot = changed(r, i);
    return (
      <div key={`${pinned ? 'p' : 'r'}-${r.id}`} className="group flex items-center" data-testid={`rec-${pinned ? 'pin' : 'recent'}-${r.code}`}>
        <Link to={r.path} onClick={onNavigate} aria-current={activePath.startsWith(r.path) ? 'page' : undefined}
          className="carbon-nav-record-link flex min-w-0 flex-1 items-center gap-2 text-sm">
          <span className="mono shrink-0 text-xs text-mute">{r.code}</span>
          <span className="flex-1 truncate">{r.name}</span>
          {dot && <span data-testid={`rec-dot-${r.code}`} className="h-2 w-2 shrink-0 rounded-full bg-accent" role="img" aria-label={t('records.changed')} title={t('records.changed')} />}
        </Link>
        {pinned && (
          <button type="button" data-testid={`rec-unpin-${r.code}`} aria-label={`${t('records.unpin')}: ${r.code}`} onClick={() => { setRecordPinned(r, '', false); setPins(pinKeys.filter((k) => k !== recPinKey(r.id))); }}
            className="carbon-nav-action p-1"><X size={14} aria-hidden /></button>
        )}
      </div>
    );
  };
  return (
    <>
      {!!m.pins.length && (
        <div className="carbon-nav-section" data-testid="nav-pinned-records">
          <div className="carbon-nav-section-title">{t('records.pinned')}</div>
          {m.pins.map((r, i) => item(r, i, true))}
        </div>
      )}
      {(!!viewPins.length || !!setPinsList.length) && (
        <div className="carbon-nav-section" data-testid="nav-pinned-views-settings">
          <div className="carbon-nav-section-title">{t('records.pinned')}</div>
          {viewPins.map((v) => (
            <div key={v.key} className="group flex items-center">
              <Link to={`/?view_id=${v.id}`} onClick={onNavigate} className="carbon-nav-record-link flex min-w-0 flex-1 items-center gap-2 text-sm">
                <span className="flex-1 truncate">{t('savedViews.label', { defaultValue: 'Saved view' })}</span></Link>
              <button type="button" aria-label={t('records.unpin')} className="carbon-nav-action p-1"
                onClick={() => setPins(pinKeys.filter((k) => k !== v.key))}><X size={14} aria-hidden /></button>
            </div>))}
          {setPinsList.map((k) => (
            <div key={k} className="group flex items-center">
              <Link to={`/admin/settings/${k.slice(4).replace(/_/g, '/')}`} onClick={onNavigate} className="carbon-nav-record-link flex min-w-0 flex-1 items-center gap-2 text-sm">
                <span className="flex-1 truncate">{k.slice(4).replace(/_/g, ' / ')}</span></Link>
              <button type="button" aria-label={t('records.unpin')} className="carbon-nav-action p-1"
                onClick={() => setPins(pinKeys.filter((x) => x !== k))}><X size={14} aria-hidden /></button>
            </div>))}
        </div>
      )}
      {!!recent.length && (
        <div className="carbon-nav-section" data-testid="nav-recent-records">
          <div className="carbon-nav-section-title flex items-center justify-between">
            <span>{t('records.recent')}</span>
            <button type="button" data-testid="rec-clear" className="font-normal hover:text-ink" onClick={clearRecentRecords}>{t('records.clear')}</button>
          </div>
          {recent.map((r, i) => item(r, m.pins.length + i, false))}
        </div>
      )}
    </>
  );
}
