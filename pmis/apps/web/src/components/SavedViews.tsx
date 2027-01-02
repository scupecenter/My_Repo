import { Bookmark, ChevronLeft, ChevronRight, Link2, Pin, PinOff, Save, Star, Share2, Trash2, UserCheck } from 'lucide-react';
import { Bookmark, Link2, Bell, BellOff, Pin, PinOff, Save, Star, Share2, Trash2, UserCheck } from 'lucide-react';
import { UNDO_MS } from '@/lib/optimistic';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useGroups, useRoles } from '@/api/admin';
import { useRegions } from '@/api/sites';
import { useUiFeatures } from '@/api/uiFeatures';
import type { UserPickerItem } from '@/api/types';
import { importLocalViews, useDefaultViewOps, useDefaultViews, useHomePinOps, useHomePins, useSavedViewOps, useSavedViews, useViewSubscriptionOps, useViewSubscriptions, type LocalView, type SavedView, type SavedViewAudience, type SavedViewColumns, type SavedViewSort } from '@/api/views';
import { loadPref, savePref } from '@/lib/localPref';
import { useExtra } from '@/lib/uiExtras';
import { addRecent, folderOf, FOLDER_KEY, foldersOf } from '@/lib/viewFolders';
import type { Prefs } from '@/lib/tablePrefs';
import { errText, FormDialog } from './FormDialog';
import { PeoplePicker } from './PeoplePicker';
import { useToast } from './Toast';
import { Select } from '@/components/ui/Select';

/** The column control of the screen, when it has one (TableKit `useTablePrefs`). */
type ViewTable = { prefs: Prefs; apply: (c: SavedViewColumns) => void; screen?: string };

/**
 * Column isolation: a view stores the columns of the table it was saved from, and stamps that table's key in its filters
 * (`_columns_for`). When one view screen serves two tables (Site tasks: grid and timeline; Library archive: set and seed;
 * Daily Plan: its tabs; Site Master menus), a view applies its columns only to the table that saved it, so hiding, ordering or
 * sizing a column in one list never changes another. The filters still apply everywhere. A view saved before the stamp existed
 * has none: on a `sharedScreen` its columns are skipped, elsewhere they apply as before.
 */
export const COLUMNS_FOR = '_columns_for';
export const columnsApply = (v: { filters?: Record<string, unknown>; columns?: unknown }, table: { screen?: string } | undefined, sharedScreen: boolean): boolean => {
  if (!table || !Object.keys((v.columns ?? {}) as object).length) return false;
  const stamp = v.filters?.[COLUMNS_FOR];
  if (typeof stamp === 'string') return !table.screen || stamp === table.screen;
  return !sharedScreen;
};
const withoutStamp = (f: Record<string, unknown> | undefined) => { const { [COLUMNS_FOR]: _drop, [FOLDER_KEY]: _folder, ...rest } = f ?? {}; void _drop; void _folder; return rest; };

/** The browser key of the old local views (before P10); they are imported to the server on first use and then removed. */
// legacyKey uses the 'pmis.logviews.*' prefix: it imports views a user saved in this browser before P10.
// The key stays as it is.
export const legacyKey = (screen: string) => `pmis.logviews.${screen}`;

/**
 * Saved views of one list screen (P10, owner answers Q115 and Q117). A view is the screen's filters, its columns (order, hidden, width, density)
 * and its sort, kept on the server per user. The owner may share it with roles, groups, people or everyone when they hold views.share; the server
 * strips columns a reader may not see and never shows another user's private view. Views are versioned and deactivated, never deleted.
 */
export function SavedViews<F>({ screen, value, onApply, empty, table, sort, onSort, sharedScreen = false }: {
  screen: string; value: F; onApply: (f: F) => void; empty: F; table?: ViewTable; sort?: SavedViewSort[]; onSort?: (s: SavedViewSort[]) => void;
  /** another table uses this view screen too (see COLUMNS_FOR) */
  sharedScreen?: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSavedViews(screen);
  const ops = useSavedViewOps(screen);
  const pinsQ = useHomePins();
  const pinOps = useHomePinOps();
  const subsQ = useViewSubscriptions();
  const subOps = useViewSubscriptionOps();
  const defQ = useDefaultViews();
  const defOps = useDefaultViewOps();
  const defApplied = useRef(false);
  const myDefault = (defQ.data ?? []).find((d) => d.screen_key === screen);
  const [cur, setCur] = useState('');
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  // N-089: view folders (a text kept in the view's filters), the folder shown in the tabs, and the filters used lately on this screen (this browser only)
  const foldersOn = useExtra('filter_folders');
  // R3-39: views the person pinned as one-tap chips of this screen (this browser only, off until switched on in Settings)
  const chipsOn = useExtra('view_chips');
  const chipKey = `pmis.viewchips.${screen}`;
  const [chipIds, setChipIds] = useState<string[]>(() => loadPref<string[]>(chipKey, []));
  const toggleChip = (id: string) => setChipIds((c) => { const next = c.includes(id) ? c.filter((x) => x !== id) : [...c, id]; savePref(chipKey, next); return next; });
  const [newFolder, setNewFolder] = useState('');
  const [folder, setFolder] = useState('');
  const recentKey = `workspace.recentfilters.${screen}`;
  const [recent, setRecent] = useState<F[]>(() => loadPref<F[]>(recentKey, []));
  const [sharing, setSharing] = useState<SavedView | null>(null);
  const [handing, setHanding] = useState<SavedView | null>(null);
  const imported = useRef(false);
  const items = q.data?.items ?? [];
  const mine = items.filter((v) => v.is_owner), shared = items.filter((v) => !v.is_owner);
  const view = items.find((v) => v.id === cur);
  /** 9523: a dot after the name of a subscribed view that changed since the caller last opened it. */
  const mark = (id: string) => ((subsQ.data ?? []).some((x) => x.view_id === id && x.changed) ? ` ● ${t('savedViews.changed_marker')}` : '');
  // 9523: opening a view the caller subscribed to clears its "changed" marker (once per version).
  const openSub = (subsQ.data ?? []).find((x) => x.view_id === cur);
  const seenKey = openSub?.changed ? `${openSub.view_id}:${openSub.version}` : '';
  useEffect(() => { if (seenKey) subOps.seen.mutate(seenKey.split(':')[0] as string); }, [seenKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const fail = (e: unknown) => toast(errText(e, t), 'err');

  // First use: the views this browser kept locally move to the server once (the server skips what it already imported).
  useEffect(() => {
    if (imported.current || !q.isSuccess) return;
    imported.current = true;
    const local = loadPref<unknown>(legacyKey(screen), []);
    if (!Array.isArray(local) || !local.length) return;
    importLocalViews(screen, local as LocalView[]).then((r) => {
      try { localStorage.removeItem(legacyKey(screen)); } catch { /* blocked storage: the server import is idempotent */ }
      if (r.imported) { toast(t('savedViews.imported', { count: r.imported })); void q.refetch(); }
    }, () => { /* keep them locally and try again next time */ });
  }, [q.isSuccess, screen]); // eslint-disable-line react-hooks/exhaustive-deps -- one-shot local-view import guarded by imported.current; q/t are not triggers

  const content = () => ({
    filters: { ...(value as unknown as Record<string, unknown>), ...(table?.screen ? { [COLUMNS_FOR]: table.screen } : {}), ...(newFolder.trim() ? { [FOLDER_KEY]: newFolder.trim().slice(0, 60) } : {}) },
    ...(table ? { columns: { order: table.prefs.order, hidden: table.prefs.hidden, width: table.prefs.width, density: table.prefs.density, ...(table.prefs.display ? { display: table.prefs.display } : {}), ...(table.prefs.rules ? { rules: table.prefs.rules } : {}) } } : {}),
    ...(sort ? { sort } : {}),
  });
  const apply = (v: SavedView | undefined) => {
    onApply(v ? ({ ...(empty as object), ...withoutStamp(v.filters) } as F) : empty);
    if (v && table && columnsApply(v, table, sharedScreen)) table.apply(v.columns);
    if (onSort) onSort(v?.sort ?? []);
  };

  // 0.15.245: a link may name a view (?view_id, from the dashboard pins card): apply it once and drop the parameter.
  const [sp, setSp] = useSearchParams();
  const wantView = sp.get('view_id');
  /* eslint-disable react-hooks/set-state-in-effect -- applying a linked view is a one-shot external trigger (the URL), not derived state */
  useEffect(() => {
    if (!wantView || !q.isSuccess) return;
    const v = (q.data?.items ?? []).find((x) => x.id === wantView);
    if (v) { setCur(v.id); apply(v); }
    const next = new URLSearchParams(sp); next.delete('view_id'); setSp(next, { replace: true });
  }, [wantView, q.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps -- one-shot URL view trigger; apply/sp/setSp must not retrigger it
  // 0.15.582: the person's default view of this screen opens by itself, once, when the link names no filter or view of its own.
  useEffect(() => {
    if (defApplied.current || !q.isSuccess || !defQ.isSuccess) return;
    defApplied.current = true;
    if (wantView || sp.toString() !== '') return;
    const v = (q.data?.items ?? []).find((x) => x.id === myDefault?.view_id);
    if (v) { setCur(v.id); apply(v); }
  }, [q.isSuccess, defQ.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps -- one-shot default-view apply guarded by defApplied.current
  /* eslint-enable react-hooks/set-state-in-effect */
  // the filters the person used lately: kept after a pause, only when something is filtered, and not twice
  const valueKey = JSON.stringify(value), emptyKey = JSON.stringify(empty);
  useEffect(() => {
    if (valueKey === emptyKey) return;
    const id = window.setTimeout(() => {
      setRecent((r) => { const next = addRecent(r, JSON.parse(valueKey) as F); if (next !== r) savePref(recentKey, next); return next; });
    }, 1500);
    return () => window.clearTimeout(id);
  }, [valueKey, emptyKey, recentKey]);
  const save = () => {
    const n = name.trim();
    if (!n) return;
    ops.create.mutate({ name: n, ...content() }, { onSuccess: (v) => { setCur(v.id); setName(''); setNewFolder(''); setNaming(false); toast(t('savedViews.saved')); }, onError: fail });
  };
  const update = (v: SavedView) => ops.update.mutate({ view: v, patch: content() }, { onSuccess: () => toast(t('savedViews.updated')), onError: fail });

  const chips = chipsOn ? items.filter((v) => chipIds.includes(v.id)) : [];
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="saved-views" data-screen={screen}>
      {chips.length > 0 && (
        <div className="flex w-full flex-wrap items-center gap-1" role="group" aria-label={t('savedViews.chips')} data-testid="views-chips">
          {chips.map((v) => (
            <button key={v.id} type="button" className={`chip ${cur === v.id ? 'bg-accentBg text-accentText' : ''}`} aria-pressed={cur === v.id} data-testid={`views-chip-${v.id}`}
              onClick={() => { const next = cur === v.id ? '' : v.id; setCur(next); apply(next ? v : undefined); }}>{v.name}</button>
          ))}
        </div>
      )}
      <Bookmark size={14} aria-hidden className="text-mute" />
      {foldersOn && foldersOf(items).length > 0 && (
        <Select className="input w-auto" aria-label={t('savedViews.folder')} title={t('savedViews.folder_hint')} data-testid="views-folder" value={folder} onChange={(e) => { setFolder(e.target.value); if (cur && e.target.value && folderOf(view) !== e.target.value) { setCur(''); apply(undefined); } }}>
          <option value="">{t('savedViews.all_folders')}</option>
          {foldersOf(items).map((f) => <option key={f} value={f}>{f}</option>)}
        </Select>
      )}
      <ViewTabs screen={screen} cur={cur} items={foldersOn && folder ? items.filter((v) => folderOf(v) === folder) : items} onPick={(id) => { setCur(id); apply(items.find((x) => x.id === id)); }} />
      <Select className="input w-auto md:hidden" aria-label={t('savedViews.label')} data-testid="views-select" value={cur}
        onChange={(e) => { setCur(e.target.value); apply(items.find((x) => x.id === e.target.value)); }}>
        <option value="">{t('savedViews.default')}</option>
        {!!mine.length && <optgroup label={t('savedViews.mine')}>{mine.map((v) => <option key={v.id} value={v.id}>{v.name}{v.shared ? ` · ${t('savedViews.shared_mark')}` : ''}</option>)}</optgroup>}
        {!!shared.length && <optgroup label={t('savedViews.shared_with_me')}>{shared.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.owner.display_name}</option>)}</optgroup>}
      </Select>
        {!!mine.length && <optgroup label={t('savedViews.mine')}>{mine.map((v) => <option key={v.id} value={v.id}>{v.name}{mark(v.id)}{v.shared ? ` · ${t('savedViews.shared_mark')}` : ''}</option>)}</optgroup>}
        {!!shared.length && <optgroup label={t('savedViews.shared_with_me')}>{shared.map((v) => <option key={v.id} value={v.id}>{v.name}{mark(v.id)} · {v.owner.display_name}</option>)}</optgroup>}
      </select>
      {foldersOn && recent.length > 0 && (
        <Select className="input w-auto" aria-label={t('savedViews.recent')} title={t('savedViews.recent_hint')} data-testid="views-recent" value="" onChange={(e) => { const r = recent[Number(e.target.value)]; if (r) { setCur(''); onApply({ ...(empty as object), ...(r as object) } as F); } }}>
          <option value="">{t('savedViews.recent')}</option>
          {recent.map((r, i) => <option key={i} value={i}>{Object.entries(r as Record<string, unknown>).filter(([, v]) => v !== '' && v !== null && v !== undefined && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${typeof v === 'object' ? '…' : String(v)}`).join(' · ').slice(0, 80) || '…'}</option>)}
        </Select>
      )}
      {view?.stripped_columns ? <span className="chip bg-waitBg text-waitInk" data-testid="views-stripped" title={t('savedViews.stripped_hint')}>{t('savedViews.stripped', { count: view.stripped_columns })}</span> : null}
      {view?.owner_left && <span className="chip bg-lateBg text-lateInk" data-testid="views-owner-left">{t('savedViews.owner_left')}</span>}
      {view?.can_edit && <button type="button" className="btn px-2" data-testid="views-update" aria-label={t('savedViews.update')} title={t('savedViews.update')} disabled={ops.update.isPending} onClick={() => update(view)}><Save size={14} aria-hidden /></button>}
      {view && (() => {
        const sub = (subsQ.data ?? []).find((x) => x.view_id === view.id);
        return (
          <>
            {sub?.changed && <span className="chip bg-waitBg text-waitInk" data-testid="views-sub-changed" title={t('savedViews.changed_marker')}>{t('savedViews.changed_marker')}</span>}
            {sub && (
              <select className="input w-auto" aria-label={t('savedViews.sub_mode')} data-testid="views-sub-mode" value={sub.mode} disabled={subOps.subscribe.isPending}
                onChange={(e) => subOps.subscribe.mutate({ id: view.id, mode: e.target.value as 'changes' | 'digest' }, { onError: fail })}>
                <option value="changes">{t('savedViews.mode_changes')}</option>
                <option value="digest">{t('savedViews.mode_digest')}</option>
              </select>
            )}
            <button type="button" className="btn px-2" data-testid="views-subscribe" aria-label={sub ? t('savedViews.unsubscribe') : t('savedViews.subscribe')} title={sub ? t('savedViews.unsubscribe') : t('savedViews.subscribe')} aria-pressed={!!sub} disabled={subOps.subscribe.isPending || subOps.unsubscribe.isPending}
              onClick={() => { const done = { onSuccess: () => toast(t(sub ? 'savedViews.unsubscribed' : 'savedViews.subscribed'), 'ok'), onError: fail }; if (sub) subOps.unsubscribe.mutate(view.id, done); else subOps.subscribe.mutate({ id: view.id, mode: 'changes' }, done); }}>
              {sub ? <BellOff size={14} aria-hidden /> : <Bell size={14} aria-hidden />}</button>
          </>
        );
      })()}
      {view && <button type="button" className="btn px-2" data-testid="views-pin-home" aria-label={(pinsQ.data ?? []).some((p) => p.view_id === view.id) ? t('savedViews.unpin_home') : t('savedViews.pin_home')} title={(pinsQ.data ?? []).some((p) => p.view_id === view.id) ? t('savedViews.unpin_home') : t('savedViews.pin_home')} aria-pressed={(pinsQ.data ?? []).some((p) => p.view_id === view.id)} disabled={pinOps.pin.isPending || pinOps.unpin.isPending}
        onClick={() => { const pinned = (pinsQ.data ?? []).some((p) => p.view_id === view.id); (pinned ? pinOps.unpin : pinOps.pin).mutate(view.id, { onSuccess: () => toast(t(pinned ? 'savedViews.unpinned_home' : 'savedViews.pinned_home'), 'ok', { ms: UNDO_MS, action: { label: t('common.undo'), onClick: () => (pinned ? pinOps.pin : pinOps.unpin).mutate(view.id, { onError: fail }) } }), onError: fail }); }}>
        {(pinsQ.data ?? []).some((p) => p.view_id === view.id) ? <PinOff size={14} aria-hidden /> : <Pin size={14} aria-hidden />}</button>}
      {chipsOn && view && <button type="button" className="btn px-2" data-testid="views-chip-toggle" aria-pressed={chipIds.includes(view.id)} aria-label={t(chipIds.includes(view.id) ? 'savedViews.chip_unpin' : 'savedViews.chip_pin')} title={t(chipIds.includes(view.id) ? 'savedViews.chip_unpin' : 'savedViews.chip_pin')} onClick={() => toggleChip(view.id)}><Bookmark size={14} aria-hidden fill={chipIds.includes(view.id) ? 'currentColor' : 'none'} /></button>}
      {view && (() => { const isDef = myDefault?.view_id === view.id; const label = t(isDef ? 'savedViews.clear_default' : 'savedViews.set_default');
        return <button type="button" className="btn px-2" data-testid="views-default" aria-pressed={isDef} aria-label={label} title={label} disabled={defOps.set.isPending || defOps.clear.isPending}
          onClick={() => (isDef ? defOps.clear : defOps.set).mutate(view.id, { onSuccess: () => toast(t(isDef ? 'savedViews.default_cleared' : 'savedViews.default_set')), onError: fail })}>
          <Star size={14} aria-hidden fill={isDef ? 'currentColor' : 'none'} /></button>; })()}
      {/* LNK-4: a view is shareable through its link (?view_id=, applied on open since 0.15.245); copy the address of this view. `view=` is not used: Site pages already use it for phases. */}
      {view && <button type="button" className="btn px-2" data-testid="views-copy-link" aria-label={t('savedViews.copy_link')} title={t('savedViews.copy_link_hint')}
        onClick={() => { const u = new URL(window.location.href); u.searchParams.set('view_id', view.id); void navigator.clipboard?.writeText(u.toString()).then(() => toast(t('savedViews.link_copied')), fail); }}>
        <Link2 size={14} aria-hidden /></button>}
      {view?.can_share && <button type="button" className="btn px-2" data-testid="views-share" aria-label={t('savedViews.share')} title={t('savedViews.share')} onClick={() => setSharing(view)}><Share2 size={14} aria-hidden /></button>}
      {view?.can_edit && view.shared && <button type="button" className="btn px-2" data-testid="views-transfer" aria-label={t('savedViews.transfer')} title={t('savedViews.transfer')} onClick={() => setHanding(view)}><UserCheck size={14} aria-hidden /></button>}
      {view?.can_edit && <button type="button" className="btn px-2" data-testid="views-delete" aria-label={t('savedViews.deactivate')} title={t('savedViews.deactivate')}
        onClick={() => ops.deactivate.mutate({ view, reason: view.is_owner ? undefined : t('savedViews.deactivate') }, { onSuccess: () => { setCur(''); toast(t('savedViews.deactivated')); }, onError: fail })}><Trash2 size={14} aria-hidden /></button>}
      {naming
        ? <>{foldersOn && <input className="input w-32" data-testid="views-folder-name" aria-label={t('savedViews.folder')} placeholder={t('savedViews.folder')} maxLength={60} list={`views-folders-${screen}`} value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />}
          {foldersOn && <datalist id={`views-folders-${screen}`}>{foldersOf(items).map((f) => <option key={f} value={f} />)}</datalist>}
          <input className="input w-40" data-testid="views-name" aria-label={t('savedViews.name')} placeholder={t('savedViews.name')} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
          <button type="button" className="btn btn-accent" data-testid="views-name-ok" disabled={ops.create.isPending} onClick={save}>{t('common.save')}</button></>
        : <button type="button" className="btn" data-testid="views-save" onClick={() => setNaming(true)}>{t('savedViews.save')}</button>}
      {sharing && <ShareDialog view={sharing} scope={q.data?.can_share ?? 'none'} manager={!!q.data?.can_manage} onClose={() => setSharing(null)}
        onSave={(audience, reason) => ops.update.mutate({ view: sharing, patch: { audience, ...(reason ? { reason } : {}) } }, { onSuccess: () => { setSharing(null); toast(t('savedViews.share_saved')); }, onError: fail })} busy={ops.update.isPending} />}
      {handing && <TransferDialog view={handing} onClose={() => setHanding(null)} busy={ops.transfer.isPending}
        onSave={(owner, reason) => ops.transfer.mutate({ view: handing, owner_id: owner, reason }, { onSuccess: () => { setHanding(null); setCur(''); toast(t('savedViews.transferred')); }, onError: fail })} />}
    </div>
  );
}

/**
 * Saved views as tabs (item 3, tabbed view switcher): the default view first, then my views, then the views shared with me. Arrow keys, Home and End move
 * between tabs (the direction follows the page, so RTL mirrors). On a narrow screen the select above shows instead, so nothing is lost. A shared view
 * shows its owner in the tooltip. Same state as the select: choosing a tab applies the view.
 */
function ViewTabs({ screen, cur, items, onPick }: { screen: string; cur: string; items: SavedView[]; onPick: (id: string) => void }) {
  const { t } = useTranslation();
  const pills = useUiFeatures().view_pills.enabled;
  const orderKey = `pmis.viewpills.${screen}`;
  const [order, setOrder] = useState<string[]>(() => loadPref<string[]>(orderKey, []));
  const rawTabs = [{ id: '', label: t('savedViews.default'), title: '' }, ...items.filter((v) => v.is_owner).map((v) => ({ id: v.id, label: v.name, title: v.shared ? t('savedViews.shared_mark') : '' })), ...items.filter((v) => !v.is_owner).map((v) => ({ id: v.id, label: v.name, title: v.owner.display_name }))];
  // N-079: with pills on, each person orders the tabs; the default tab stays first and a view not yet ordered keeps its place at the end
  const tabs = pills
    ? [rawTabs[0]!, ...[...rawTabs.slice(1)].sort((a, b) => { const ia = order.indexOf(a.id), ib = order.indexOf(b.id); return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib); })]
    : rawTabs;
  const shift = (dir: -1 | 1) => {
    const ids = tabs.slice(1).map((x) => x.id);
    const at = ids.indexOf(cur);
    const to = at + dir;
    if (at < 0 || to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to]!, ids[at]!];
    // The tabs may be folder-filtered, so merge the swap into the saved order instead of replacing it:
    // ids not shown keep their exact places, shown ids take the shown places in their new sequence,
    // and a shown id with no saved place yet is appended in sequence.
    const shown = new Set(ids);
    const queue = [...ids];
    const seen = new Set<string>();
    const merged: string[] = [];
    for (const id of order) {
      if (seen.has(id)) continue;
      seen.add(id);
      merged.push(shown.has(id) ? queue.shift()! : id);
    }
    merged.push(...queue);
    setOrder(merged);
    savePref(orderKey, merged);
  };
  const selIdx = tabs.findIndex((x) => x.id === cur);
  const rtlNow = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const rtl = document.documentElement.dir === 'rtl';
    const at = tabs.findIndex((x) => x.id === cur);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : e.key === (rtl ? 'ArrowLeft' : 'ArrowRight') ? (at + 1) % tabs.length : e.key === (rtl ? 'ArrowRight' : 'ArrowLeft') ? (at - 1 + tabs.length) % tabs.length : -1;
    if (next < 0) return;
    e.preventDefault();
    const id = tabs[next]!.id;
    onPick(id);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="views-tab-${screen}-${id || 'default'}"]`)?.focus());
  };
  return (
    <div role="tablist" tabIndex={-1} aria-label={t('savedViews.label')} data-testid="views-tabs" className="hidden max-w-full items-center gap-1 overflow-x-auto md:flex" onKeyDown={move}>
      {tabs.map((x) => (
        <button key={x.id || 'default'} type="button" role="tab" aria-selected={cur === x.id} tabIndex={cur === x.id ? 0 : -1} title={x.title || undefined}
          data-testid={`views-tab-${screen}-${x.id || 'default'}`} onClick={() => onPick(x.id)}
          className={`transition-colors motion-reduce:transition-none whitespace-nowrap ${pills ? 'rounded-full' : 'rounded-md'} border px-3 py-1 text-sm ${cur === x.id ? 'border-accent bg-accentSoft font-semibold text-accentText' : 'border-line text-mute hover:border-mute hover:text-ink'}`}>
          {x.label}
        </button>
      ))}
      {pills && selIdx > 0 && (
        <>
          <button type="button" className="btn px-1" data-testid="views-pill-earlier" aria-label={t('savedViews.pill_earlier')} title={t('savedViews.pill_earlier')} disabled={selIdx <= 1} onClick={() => shift(-1)}><ChevronLeft size={14} aria-hidden className={rtlNow ? 'rotate-180' : ''} /></button>
          <button type="button" className="btn px-1" data-testid="views-pill-later" aria-label={t('savedViews.pill_later')} title={t('savedViews.pill_later')} disabled={selIdx >= tabs.length - 1} onClick={() => shift(1)}><ChevronRight size={14} aria-hidden className={rtlNow ? 'rotate-180' : ''} /></button>
        </>
      )}
    </div>
  );
}

function ShareDialog({ view, scope, manager, onClose, onSave, busy }: {
  view: SavedView; scope: 'none' | 'limited' | 'all'; manager: boolean; onClose: () => void; onSave: (a: SavedViewAudience, reason: string) => void; busy: boolean;
}) {
  const { t, i18n } = useTranslation();
  const a = view.audience;
  const [everyone, setEveryone] = useState(!!a?.everyone);
  const [people, setPeople] = useState<UserPickerItem[]>((a?.users ?? []).map((u) => ({ id: u.id, display_name: u.display_name, employee_id: u.employee_id ?? null }) as UserPickerItem));
  const [roles, setRoles] = useState<Set<string>>(new Set((a?.roles ?? []).map((r) => r.id)));
  const [groups, setGroups] = useState<Set<string>>(new Set((a?.groups ?? []).map((g) => g.id)));
  // F3 (0.15.31): regions of the audience
  const [regions, setRegions] = useState<Set<number>>(new Set((a?.regions ?? []).map((r) => r.id)));
  const rolesQ = useRoles(), groupsQ = useGroups(), regionsQ = useRegions();
  const flipN = (s: Set<number>, id: number) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  const flip = (s: Set<string>, id: string) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  const other = !view.is_owner;
  return (
    <FormDialog open onClose={onClose} title={t('savedViews.share_title', { name: view.name })} testid="views-share-dialog" withReason={other} busy={busy} submitLabel={t('savedViews.share_save')}
      onSubmit={(reason) => onSave({ everyone, user_ids: people.map((p) => p.id), role_ids: [...roles], group_ids: [...groups], region_ids: [...regions].sort((x, y) => x - y) }, reason)}>
      <p className="text-sm text-mute">{t('savedViews.share_hint')}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="views-share-everyone" checked={everyone} disabled={scope !== 'all' && !manager} onChange={(e) => setEveryone(e.target.checked)} />
        {t('savedViews.everyone')}
      </label>
      {scope !== 'all' && !manager && <p className="text-xs text-mute" data-testid="views-share-limited">{t('savedViews.limited_hint')}</p>}
      <div><div className="mb-1 text-sm font-semibold">{t('savedViews.people')}</div><PeoplePicker id="views-share-people" value={people} onChange={setPeople} /></div>
      {rolesQ.isSuccess && !!rolesQ.data.length && (
        <fieldset className="max-h-32 overflow-y-auto text-sm" data-testid="views-share-roles"><legend className="font-semibold">{t('savedViews.roles')}</legend>
          {rolesQ.data.filter((r) => r.is_active).map((r) => <label key={r.id} className="flex items-center gap-2"><input type="checkbox" checked={roles.has(r.id)} onChange={() => setRoles((s) => flip(s, r.id))} />{(i18n.language === 'ar' && r.name_ar) || r.name_en}</label>)}
        </fieldset>
      )}
      {regionsQ.isSuccess && !!regionsQ.data.length && (
        <fieldset className="text-sm" data-testid="views-share-regions"><legend className="font-semibold">{t('savedViews.regions')}</legend>
          <p className="text-xs text-mute">{t('savedViews.regions_hint')}</p>
          <div className="flex flex-wrap gap-x-4">
            {regionsQ.data.map((r) => <label key={r.id} className="flex items-center gap-2"><input type="checkbox" data-testid={`views-share-region-${r.id}`} checked={regions.has(r.id)} onChange={() => setRegions((s) => flipN(s, r.id))} />{(i18n.language === 'ar' && r.name_ar) || r.name_en}</label>)}
          </div>
        </fieldset>
      )}
      {groupsQ.isSuccess && !!groupsQ.data.length && (
        <fieldset className="max-h-32 overflow-y-auto text-sm" data-testid="views-share-groups"><legend className="font-semibold">{t('savedViews.groups')}</legend>
          {groupsQ.data.map((g) => <label key={g.id} className="flex items-center gap-2"><input type="checkbox" checked={groups.has(g.id)} onChange={() => setGroups((s) => flip(s, g.id))} />{g.name}</label>)}
        </fieldset>
      )}
    </FormDialog>
  );
}

function TransferDialog({ view, onClose, onSave, busy }: { view: SavedView; onClose: () => void; onSave: (owner: string, reason: string) => void; busy: boolean }) {
  const { t } = useTranslation();
  const [to, setTo] = useState<UserPickerItem[]>([]);
  return (
    <FormDialog open onClose={onClose} title={t('savedViews.transfer_title', { name: view.name })} testid="views-transfer-dialog" busy={busy} disabled={!to.length} submitLabel={t('savedViews.transfer')}
      onSubmit={(reason) => to[0] && onSave(to[0].id, reason)}>
      <p className="text-sm text-mute">{t('savedViews.transfer_hint')}</p>
      <PeoplePicker id="views-transfer-to" single value={to} onChange={setTo} />
    </FormDialog>
  );
}
