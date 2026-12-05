import { useQueries } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import type { SiteDetail } from '@/api/types';
import { NavSection } from './NavSection';
import { usePinList } from '@/api/pins';
import { parseRecPin, recPinKey } from '@/lib/pinKeys';
import { clearRecentRecords, recordChanged, setRecordPinned, siteSignature, useRecordMemory, type RecRef } from '@/lib/recordMemory';

/**
 * Item 5: pinned and recent records in the sidebar. The dot means "changed since you last had it open". It reads the same site endpoint as the Site page,
 * so a site the person may not see is simply not shown as changed (the request fails and nothing is claimed). Refreshed at most every two minutes.
 */
export function SidebarRecords({ activePath, onNavigate, pages }: { activePath: string; onNavigate?: () => void; pages?: ReactNode[] }) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  const m = { ...mem, pins: pinned };
  const recent = m.recent.filter((r) => !m.pins.some((p) => p.id === r.id));
  const all = [...m.pins, ...recent];
  const live = useQueries({
    queries: all.map((r) => ({ queryKey: ['site', r.id], queryFn: () => api.get<SiteDetail>(`/sites/${r.id}`), staleTime: 120_000, retry: false })),
  });
  const pageRows = pages ?? [];
  if (!all.length && !pageRows.length) return null;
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
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm text-ink hover:bg-hover">
          <span className="mono shrink-0 text-xs text-mute">{r.code}</span>
          <span className="flex-1 truncate">{r.name}</span>
          {dot && <span data-testid={`rec-dot-${r.code}`} className="h-2 w-2 shrink-0 rounded-full bg-accent" role="img" aria-label={t('records.changed')} title={t('records.changed')} />}
        </Link>
        {pinned && (
          <button type="button" data-testid={`rec-unpin-${r.code}`} aria-label={`${t('records.unpin')}: ${r.code}`} onClick={() => { setRecordPinned(r, '', false); setPins(pinKeys.filter((k) => k !== recPinKey(r.id))); }}
            className="rounded-md p-1 text-faint hover:bg-hover hover:text-ink"><X size={14} aria-hidden /></button>
        )}
      </div>
    );
  };
  // DS-5: one Recent section holds the pages and the records the person opened lately; Pinned records have their own. Both collapse and remember it.
  return (
    <>
      {!!m.pins.length && (
        <NavSection id="pinned_records" title={t('records.pinned')} testid="nav-pinned-records">
          {m.pins.map((r, i) => item(r, i, true))}
        </NavSection>
      )}
      {(!!recent.length || !!pageRows.length) && (
        <NavSection id="recent" title={t('nav.recent')} testid="nav-recent"
          actions={!!recent.length && <button type="button" data-testid="rec-clear" className="font-normal hover:text-ink" onClick={clearRecentRecords}>{t('records.clear')}</button>}>
          {pageRows}
          {!!recent.length && <div data-testid="nav-recent-records">{recent.map((r, i) => item(r, m.pins.length + i, false))}</div>}
        </NavSection>
      )}
    </>
  );
}
