import * as Popover from '@radix-ui/react-popover';
import { Bookmark, Check, ChevronDown, List, Link2, Pin, PinOff, Save, Star, Share2, Trash2, UserCheck } from 'lucide-react';
import { UNDO_MS } from '@/lib/optimistic';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useGroups, useRoles } from '@/api/admin';
import { useRegions } from '@/api/sites';
import type { UserPickerItem } from '@/api/types';
import { importLocalViews, useDefaultViewOps, useDefaultViews, useHomePinOps, useHomePins, useSavedViewOps, useSavedViews, type LocalView, type SavedView, type SavedViewAudience, type SavedViewColumns, type SavedViewSort } from '@/api/views';
import { loadPref, savePref } from '@/lib/localPref';
import { useExtra } from '@/lib/uiExtras';
import { addRecent, folderOf, FOLDER_KEY, foldersOf } from '@/lib/viewFolders';
import type { Prefs } from '@/lib/tablePrefs';
import { useLastUsedViews } from '@/lib/viewPrefs';
import { errText, FormDialog } from './FormDialog';
import { PeoplePicker } from './PeoplePicker';
import { useToast } from './Toast';

/** The column control of the screen, when it has one (TableKit `useTablePrefs`). */
export type ViewTable = { prefs: Prefs; apply: (c: SavedViewColumns) => void; screen?: string };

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
  const defQ = useDefaultViews();
  const defOps = useDefaultViewOps();
  const defApplied = useRef(false);
  const { lastUsed, remember, ready: prefsReady } = useLastUsedViews();
  const myDefault = (defQ.data ?? []).find((d) => d.screen_key === screen);
  const [cur, setCur] = useState('');
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  // N-089: view folders (a text kept in the view's filters), the folder shown in the tabs, and the filters used lately on this screen (this browser only)
  const foldersOn = useExtra('filter_folders');
  const [newFolder, setNewFolder] = useState('');
  const [folder, setFolder] = useState('');
  const recentKey = `sham.recentfilters.${screen}`;
  const [recent, setRecent] = useState<F[]>(() => loadPref<F[]>(recentKey, []));
  const [sharing, setSharing] = useState<SavedView | null>(null);
  const [handing, setHanding] = useState<SavedView | null>(null);
  const imported = useRef(false);
  const items = q.data?.items ?? [];
  const mine = items.filter((v) => v.is_owner), shared = items.filter((v) => !v.is_owner);
  const view = items.find((v) => v.id === cur);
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
  }, [q.isSuccess, screen]); // eslint-disable-line react-hooks/exhaustive-deps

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
  // an explicit pick (the dropdown, a recent filter, a view link) is remembered as the last used view of this screen (0.15.9532)
  const pick = (v: SavedView | undefined) => { apply(v); remember(screen, v?.id ?? null); };

  // 0.15.245: a link may name a view (?view_id, from the dashboard pins card): apply it once and drop the parameter.
  const [sp, setSp] = useSearchParams();
  const wantView = sp.get('view_id');
  /* eslint-disable react-hooks/set-state-in-effect -- applying a linked view is a one-shot external trigger (the URL), not derived state */
  useEffect(() => {
    if (!wantView || !q.isSuccess) return;
    const v = (q.data?.items ?? []).find((x) => x.id === wantView);
    if (v) { setCur(v.id); pick(v); }
    const next = new URLSearchParams(sp); next.delete('view_id'); setSp(next, { replace: true });
  }, [wantView, q.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps
  // 0.15.582 + 0.15.9532: the view of this screen opens by itself, once, when the link names no filter or view of its own:
  // the default saved view first, then the last used view of this screen, then the plain List.
  useEffect(() => {
    if (defApplied.current || !q.isSuccess || !defQ.isSuccess || !prefsReady) return;
    defApplied.current = true;
    if (wantView || sp.toString() !== '') return;
    const all = q.data?.items ?? [];
    const v = all.find((x) => x.id === myDefault?.view_id) ?? all.find((x) => x.id === lastUsed[screen]);
    if (v) { setCur(v.id); apply(v); }
  }, [q.isSuccess, defQ.isSuccess, prefsReady]); // eslint-disable-line react-hooks/exhaustive-deps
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

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="saved-views" data-screen={screen}>
      {foldersOn && foldersOf(items).length > 0 && (
        <select className="input w-auto" aria-label={t('savedViews.folder')} title={t('savedViews.folder_hint')} data-testid="views-folder" value={folder} onChange={(e) => { setFolder(e.target.value); if (cur && e.target.value && folderOf(view) !== e.target.value) { setCur(''); apply(undefined); } }}>
          <option value="">{t('savedViews.all_folders')}</option>
          {foldersOf(items).map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      )}
      <ViewMenu screen={screen} cur={cur} mine={mine} shared={shared} items={foldersOn && folder ? items.filter((v) => folderOf(v) === folder) : items} onPick={(id) => { setCur(id); pick(items.find((x) => x.id === id)); }} />
      {foldersOn && recent.length > 0 && (
        <select className="input w-auto" aria-label={t('savedViews.recent')} title={t('savedViews.recent_hint')} data-testid="views-recent" value="" onChange={(e) => { const r = recent[Number(e.target.value)]; if (r) { setCur(''); onApply({ ...(empty as object), ...(r as object) } as F); } }}>
          <option value="">{t('savedViews.recent')}</option>
          {recent.map((r, i) => <option key={i} value={i}>{Object.entries(r as Record<string, unknown>).filter(([, v]) => v !== '' && v !== null && v !== undefined && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${typeof v === 'object' ? '…' : String(v)}`).join(' · ').slice(0, 80) || '…'}</option>)}
        </select>
      )}
      {view?.stripped_columns ? <span className="chip bg-waitBg text-waitInk" data-testid="views-stripped" title={t('savedViews.stripped_hint')}>{t('savedViews.stripped', { count: view.stripped_columns })}</span> : null}
      {view?.owner_left && <span className="chip bg-lateBg text-lateInk" data-testid="views-owner-left">{t('savedViews.owner_left')}</span>}
      {view?.can_edit && <button type="button" className="btn px-2" data-testid="views-update" aria-label={t('savedViews.update')} title={t('savedViews.update')} disabled={ops.update.isPending} onClick={() => update(view)}><Save size={14} aria-hidden /></button>}
      {view && <button type="button" className="btn px-2" data-testid="views-pin-home" aria-label={(pinsQ.data ?? []).some((p) => p.view_id === view.id) ? t('savedViews.unpin_home') : t('savedViews.pin_home')} title={(pinsQ.data ?? []).some((p) => p.view_id === view.id) ? t('savedViews.unpin_home') : t('savedViews.pin_home')} aria-pressed={(pinsQ.data ?? []).some((p) => p.view_id === view.id)} disabled={pinOps.pin.isPending || pinOps.unpin.isPending}
        onClick={() => { const pinned = (pinsQ.data ?? []).some((p) => p.view_id === view.id); (pinned ? pinOps.unpin : pinOps.pin).mutate(view.id, { onSuccess: () => toast(t(pinned ? 'savedViews.unpinned_home' : 'savedViews.pinned_home'), 'ok', { ms: UNDO_MS, action: { label: t('common.undo'), onClick: () => (pinned ? pinOps.pin : pinOps.unpin).mutate(view.id, { onError: fail }) } }), onError: fail }); }}>
        {(pinsQ.data ?? []).some((p) => p.view_id === view.id) ? <PinOff size={14} aria-hidden /> : <Pin size={14} aria-hidden />}</button>}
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
 * Saved views as one View dropdown (the columns-and-direct-edit plan, P2 table basics): an icon and the name of the view that is on, replacing
 * the row of view buttons. The list holds the plain List first, then my views, then the views shared with me (a shared view shows its owner
 * under the name). The keyboard model is the one of the Layout panel: Enter or Space opens, the arrows, Home and End move over the items,
 * Enter picks, Escape closes and the focus returns to the button; the list is vertical and uses logical properties, so a right-to-left page
 * needs nothing more. Every item keeps the test id its tab had (`views-tab-<screen>-<id>`). A pick is the same state as the old tabs:
 * it applies the view and is remembered as the last used view of the screen (0.15.9532).
 */
function ViewMenu({ screen, cur, mine, shared, items, onPick }: { screen: string; cur: string; mine: SavedView[]; shared: SavedView[]; items: SavedView[]; onPick: (id: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  type Entry = { id: string; label: string; hint?: string; icon: React.ReactNode; group?: string };
  const shown = (v: SavedView) => items.some((x) => x.id === v.id);
  const entries: Entry[] = [
    { id: '', label: t('savedViews.default'), icon: <List size={14} aria-hidden /> },
    ...mine.filter(shown).map((v) => ({ id: v.id, label: v.name, hint: v.shared ? t('savedViews.shared_mark') : undefined, icon: <Bookmark size={14} aria-hidden />, group: 'mine' })),
    ...shared.filter(shown).map((v) => ({ id: v.id, label: v.name, hint: v.owner.display_name, icon: <Share2 size={14} aria-hidden />, group: 'shared' })),
  ];
  const current = entries.find((e) => e.id === cur) ?? entries[0]!;
  const focusAt = (i: number) => refs.current[(i + entries.length) % entries.length]?.focus();
  useEffect(() => {
    if (!open) return;
    const at = Math.max(0, entries.findIndex((e) => e.id === cur));
    const h = window.setTimeout(() => refs.current[at]?.focus(), 0);
    return () => window.clearTimeout(h);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); focusAt(i + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusAt(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); focusAt(0); }
    else if (e.key === 'End') { e.preventDefault(); focusAt(entries.length - 1); }
  };
  let lastGroup: string | undefined;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className="btn px-2 py-1 text-xs" data-testid="views-menu" aria-haspopup="dialog" aria-expanded={open}
          aria-label={`${t('savedViews.label')}: ${current.label}`} title={t('savedViews.label')}>
          <Bookmark size={14} aria-hidden className="text-mute" /><span className="max-w-40 truncate">{current.label}</span><ChevronDown size={12} aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} role="dialog" aria-label={t('savedViews.label')} className="card z-50 w-64 space-y-1 p-2 text-sm shadow-lg" data-testid="views-menu-panel">
          <div role="radiogroup" aria-label={t('savedViews.label')}>
            {entries.map((e, i) => {
              const head = e.group && e.group !== lastGroup && entries.some((x) => x.group && x.group !== e.group) ? e.group : undefined;
              lastGroup = e.group ?? lastGroup;
              return (
                <div key={e.id || 'default'}>
                  {head && <div className="px-2 pt-1 text-xs font-semibold text-mute">{t(head === 'mine' ? 'savedViews.mine' : 'savedViews.shared_with_me')}</div>}
                  <button ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={e.id === cur} data-testid={`views-tab-${screen}-${e.id || 'default'}`}
                    className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-start text-sm hover:bg-hover focus-visible:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                    onKeyDown={(ev) => onKey(ev, i)} onClick={() => { setOpen(false); onPick(e.id); }}>
                    <span className="mt-0.5">{e.icon}</span>
                    <span className="flex-1"><span className="block truncate">{e.label}</span>{e.hint && <span className="block text-xs text-mute">{e.hint}</span>}</span>
                    {e.id === cur && <Check size={14} aria-hidden className="mt-0.5" />}
                  </button>
                </div>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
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
