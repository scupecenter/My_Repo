import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

type State = 'merged' | 'open' | 'closed' | 'none';
type Status = 'done' | 'carried' | 'progress' | 'incomplete' | 'unbuilt';
type Row = [id: string, status: Status, state: State, prs: number[]];
export const STATUSES: readonly Status[] = ['done', 'carried', 'progress', 'incomplete', 'unbuilt'];
export interface WorkSnapshot { exported_at: string; items: Row[] }
type Bucket = 'all' | Status | 'merged' | 'unmerged' | 'open' | 'closed' | 'none' | 'request';

const PAGE = 100;

/** The numbers of the screen, counted from the rows of the snapshot (never typed). Unmerged is every item that is not merged: open, closed without merge, or not pushed. */
export function workCounts(items: readonly Row[]) {
  const prs = new Set<number>();
  const byStatus: Record<Status, number> = { done: 0, carried: 0, progress: 0, incomplete: 0, unbuilt: 0 };
  let merged = 0, open = 0, closed = 0, none = 0, request = 0;
  for (const [, status, state, p] of items) {
    byStatus[status] += 1;
    if (state === 'merged') merged += 1; else if (state === 'open') open += 1; else if (state === 'closed') closed += 1; else none += 1;
    if (p.length === 0) request += 1;
    for (const n of p) prs.add(n);
  }
  return { total: items.length, merged, unmerged: items.length - merged, open, closed, none, request, withPr: items.length - request, prs: prs.size, byStatus };
}

const inBucket = (r: Row, b: Bucket) => b === 'all' || (STATUSES as readonly string[]).includes(b) ? b === 'all' || r[1] === b : b === 'unmerged' ? r[2] !== 'merged' : b === 'request' ? r[3].length === 0 : r[2] === b;

/**
 * Settings > Data > Work status. Read only: first the master STATUS column exactly as the master list shows it (five values and the total), then, as a second section, the build breakdown: how many items of the master list are merged and unmerged, how many have a pull request and how many are a request only,
 * and the pull requests of each item. It reads a snapshot of a master list export, shown with the date of that export; it is not live. The snapshot is refreshed by
 * running pmis/tools/work-status/build-snapshot.py on the next export. No button on this screen changes data. System Admin only (the section is hidden from others).
 */
export function WorkStatus() {
  const { t } = useTranslation();
  const [snap, setSnap] = useState<WorkSnapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [bucket, setBucket] = useState<Bucket>('all');
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(PAGE);
  useEffect(() => {
    let live = true;
    import('./workStatusSnapshot.json').then((m) => { if (live) setSnap(m.default as unknown as WorkSnapshot); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  const counts = useMemo(() => (snap ? workCounts(snap.items) : null), [snap]);
  const rows = useMemo(() => {
    if (!snap) return [];
    const needle = q.trim().toLowerCase();
    return snap.items.filter((r) => inBucket(r, bucket) && (needle === '' || r[0].toLowerCase().includes(needle) || r[3].some((n) => String(n) === needle.replace('#', ''))));
  }, [snap, bucket, q]);
  if (failed) return <p role="alert" className="card p-4 text-lateInk" data-testid="ws-error">{t('settings.ws_error')}</p>;
  if (!snap || !counts) return <p className="text-mute">{t('common.loading')}</p>;
  const stat = (key: Bucket, n: number, label = `settings.ws_${key}`) => (
    <button type="button" key={key} data-testid={`ws-stat-${key}`} aria-pressed={bucket === key} onClick={() => { setBucket(key); setShown(PAGE); }}
      className={`card flex flex-col items-start gap-1 p-3 text-start ${bucket === key ? 'ring-2 ring-accent' : ''}`}>
      <span className="text-xs text-mute">{t(label)}</span>
      <span className="text-xl font-bold tabular-nums" data-testid={`ws-count-${key}`}>{n}</span>
    </button>
  );
  return (
    <section className="space-y-3" data-testid="ws-screen">
      <p className="text-sm text-mute" data-testid="ws-stamp">{t('settings.ws_stamp', { date: snap.exported_at })}</p>
      <h2 className="font-bold">{t('settings.ws_status_title')}</h2>
      <p className="text-xs text-mute">{t('settings.ws_status_hint')}</p>
      <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-6" data-testid="ws-status-cards">
        {stat('all', counts.total, 'settings.ws_all')}
        {STATUSES.map((k) => stat(k, counts.byStatus[k], `settings.ws_status_${k}`))}
      </div>
      <h2 className="pt-2 font-bold">{t('settings.ws_build_title')}</h2>
      <p className="text-xs text-mute">{t('settings.ws_build_hint')}</p>
      <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-5" data-testid="ws-build-cards">
        {stat('merged', counts.merged)}{stat('unmerged', counts.unmerged)}{stat('open', counts.open)}{stat('closed', counts.closed)}{stat('none', counts.none)}
      </div>
      <p className="text-sm" data-testid="ws-split">{t('settings.ws_split', { withPr: counts.withPr, request: counts.request, prs: counts.prs })}</p>
      <div className="flex flex-wrap items-center gap-2">
        {stat('request', counts.request)}
        <input type="search" className="input max-w-xs" data-testid="ws-search" value={q} placeholder={t('settings.ws_search')} aria-label={t('settings.ws_search')} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} />
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm" data-testid="ws-table">
          <thead><tr className="text-start text-mute"><th className="p-2 text-start">{t('settings.ws_col_item')}</th><th className="p-2 text-start">{t('settings.ws_col_status')}</th><th className="p-2 text-start">{t('settings.ws_col_state')}</th><th className="p-2 text-start">{t('settings.ws_col_count')}</th><th className="p-2 text-start">{t('settings.ws_col_prs')}</th></tr></thead>
          <tbody>
            {rows.slice(0, shown).map((r) => (
              <tr key={r[0]} data-testid={`ws-row-${r[0]}`} className="border-t border-line">
                <td className="p-2 font-mono text-xs">{r[0]}</td>
                <td className="p-2">{t(`settings.ws_status_${r[1]}`)}</td>
                <td className="p-2">{t(`settings.ws_state_${r[2]}`)}</td>
                <td className="p-2 tabular-nums">{r[3].length === 0 ? t('settings.ws_request') : r[3].length}</td>
                <td className="p-2 tabular-nums">{r[3].map((n) => `#${n}`).join(' ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="p-3 text-mute" data-testid="ws-empty">{t('settings.ws_none_found')}</p>}
      </div>
      {rows.length > shown && <button type="button" className="btn" data-testid="ws-more" onClick={() => setShown(shown + PAGE)}>{t('settings.ws_more', { n: rows.length - shown })}</button>}
    </section>
  );
}
