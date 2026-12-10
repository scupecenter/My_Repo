import { Check, CheckCheck, Clock3, EyeOff, Flag, X } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { Notification } from '@/api/types';
import { useGroupedInbox, useInbox, useNotificationOps, type InboxFilter } from '@/api/x';
import { errText } from '@/components/FormDialog';
import { PageHeader, Toolbar } from '@/components/PageHeader';
import { SavedViews } from '@/components/SavedViews';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { TaskDrawer } from '@/components/TaskDrawer';
import { useToast } from '@/components/Toast';
import { useUiFeatures } from '@/api/uiFeatures';
import { byPriority, INBOX_TABS, inTab, isPriority, type InboxTab } from '@/lib/inboxPriority';
import { notificationTarget, snoozeDate } from '@/lib/x';
import { tripoliToday } from '@/lib/today';
import { useBulkConfirm } from '@/components/BulkConfirm';
import { groupInbox, type TriageGroupBy } from '@/lib/inboxTriage';
import { rowsOf, stepRow } from '@/lib/rowNav';
import { Tip } from '@/components/Tip';
import { InboxGroups } from '@/components/InboxGroups';
import { InboxRow } from '@/components/InboxRow';

/** P6: one Show select replaces the All/Unread buttons and the snoozed select (the kind select duplicated the tabs and is gone; a kind from a saved view shows as a removable chip). */
const SHOW = {
  all: { unread: false, snoozed: 'hide' },
  unread: { unread: true, snoozed: 'hide' },
  snoozed: { unread: false, snoozed: 'only' },
  unread_snoozed: { unread: true, snoozed: 'only' },
  all_incl: { unread: false, snoozed: 'include' },
  unread_incl: { unread: true, snoozed: 'include' },
} as const;
type ShowKey = keyof typeof SHOW;
const showKeyOf = (unread: boolean, snoozed: string): ShowKey => (Object.keys(SHOW) as ShowKey[]).find((k) => SHOW[k].unread === unread && SHOW[k].snoozed === snoozed) ?? 'all';

/** X1: everything addressed to me in one place. Read and unread, snooze to a date, filter by kind. The server hides what the caller can no longer read. */
export function Inbox() {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const filter: InboxFilter = { unread: sp.get('unread') === '1', snoozed: (['only', 'include'] as const).find((x) => x === sp.get('snoozed')) ?? 'hide', kind: sp.get('kind') ?? '' };
  const setF = (kv: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(kv)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  const { inbox: cfg, triage } = useUiFeatures();
  const tri = { keys: triage?.keys !== false, later: triage?.later ?? 'tomorrow', group: triage?.group ?? 'none' };
  /** One group-by control. `record` is the FT-11 server-side grouped view (one row per source record, in date buckets) and is the default; `none` is the flat list and `kind` the flat list under kind headers (UX-2). The setting `triage.group` picks another default; `?view=flat` from older links still means none. */
  const defaultGroup: TriageGroupBy = tri.group !== 'none' ? tri.group : 'record';
  const groupBy: TriageGroupBy = (['none', 'record', 'kind'] as const).find((x) => x === sp.get('group')) ?? (sp.get('view') === 'flat' ? 'none' : defaultGroup);
  const view = groupBy === 'record' ? 'grouped' : 'flat';
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const q = useInbox(filter, view === 'flat');
  const qg = useGroupedInbox(filter, view === 'grouped');
  const ops = useNotificationOps();
  const pk = cfg.priority_kinds;
  const tabParam = sp.get('tab');
  const tab: InboxTab = !cfg.tabs_enabled ? (sp.get('priority') === '1' ? 'priority' : 'all')
    : (INBOX_TABS as readonly string[]).includes(tabParam ?? '') ? (tabParam as InboxTab) : sp.get('priority') === '1' ? 'priority' : cfg.default_tab;
  const priorityOnly = tab === 'priority';
  const showValue = showKeyOf(filter.unread, filter.snoozed);
  const flatLoaded = q.data?.pages.flatMap((p) => p.items) ?? [];
  const groupedItems = qg.data?.groups.flatMap((g) => g.items) ?? [];
  const loaded = view === 'grouped' ? groupedItems : flatLoaded;
  const priorityCount = loaded.filter((n) => isPriority(n.kind, pk)).length;
  const items = tab === 'all' ? byPriority(loaded, pk) : loaded.filter((n) => inTab(tab, n.kind, pk));
  const pickTab = (x: InboxTab) => setF({ tab: x === cfg.default_tab ? '' : x, priority: '' });
  const unread = view === 'grouped' ? (qg.data?.unread_count ?? 0) : (q.data?.pages[0]?.unread_count ?? 0);
  const taskId = sp.get('task');
  const fail = (e: unknown) => toast(errText(e, t), 'err');

  const today = tripoliToday();
  const pick = (until: string | null) => { setOpen(false); onPick(until); };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild><button type="button" className="btn px-2 py-1 text-xs" data-testid={`inbox-snooze-${n.id}`}><Clock3 size={14} aria-hidden />{t('inbox.snooze')}</button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} data-testid={`inbox-snooze-menu-${n.id}`} className="card z-50 w-56 space-y-1 p-2">
          {(['tomorrow', 'next_sunday', 'in_a_week'] as const).map((c) => (
            <button key={c} type="button" className="btn w-full justify-start" data-testid={`inbox-snooze-${c}-${n.id}`} onClick={() => pick(snoozeDate(c, today))}>{t(`inbox.snooze_${c}`)}</button>
          ))}
          <label className="block text-xs text-mute">{t('inbox.snooze_date')}
            <DateInput className="input mt-1" min={snoozeDate('tomorrow', today)} data-testid={`inbox-snooze-date-${n.id}`} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <button type="button" className="btn w-full" data-testid={`inbox-snooze-pick-${n.id}`} disabled={!date || date < snoozeDate('tomorrow', today)} onClick={() => pick(date)}>{t('inbox.snooze_until_date')}</button>
          {n.snoozed_until && <button type="button" className="btn w-full" data-testid={`inbox-unsnooze-${n.id}`} onClick={() => pick(null)}>{t('inbox.unsnooze')}</button>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** P6: one Show select replaces the All/Unread buttons and the snoozed select (the kind select duplicated the tabs and is gone; a kind from a saved view shows as a removable chip). */
const SHOW = {
  all: { unread: false, snoozed: 'hide' },
  unread: { unread: true, snoozed: 'hide' },
  snoozed: { unread: false, snoozed: 'only' },
  unread_snoozed: { unread: true, snoozed: 'only' },
  all_incl: { unread: false, snoozed: 'include' },
  unread_incl: { unread: true, snoozed: 'include' },
} as const;
type ShowKey = keyof typeof SHOW;
const showKeyOf = (unread: boolean, snoozed: string): ShowKey => (Object.keys(SHOW) as ShowKey[]).find((k) => SHOW[k].unread === unread && SHOW[k].snoozed === snoozed) ?? 'all';

/** X1: everything addressed to me in one place. Read and unread, snooze to a date, filter by kind. The server hides what the caller can no longer read. */
export function Inbox() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const filter: InboxFilter = { unread: sp.get('unread') === '1', snoozed: (['only', 'include'] as const).find((x) => x === sp.get('snoozed')) ?? 'hide', kind: sp.get('kind') ?? '' };
  const setF = (kv: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(kv)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  const q = useInbox(filter);
  const ops = useNotificationOps();
  const { inbox: cfg, triage } = useUiFeatures();
  const tri = { keys: triage?.keys !== false, later: triage?.later ?? 'tomorrow', group: triage?.group ?? 'none' };
  const groupBy: TriageGroupBy = (['none', 'record', 'kind'] as const).find((x) => x === sp.get('group')) ?? tri.group;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const pk = cfg.priority_kinds;
  const tabParam = sp.get('tab');
  const tab: InboxTab = !cfg.tabs_enabled ? (sp.get('priority') === '1' ? 'priority' : 'all')
    : (INBOX_TABS as readonly string[]).includes(tabParam ?? '') ? (tabParam as InboxTab) : sp.get('priority') === '1' ? 'priority' : cfg.default_tab;
  const priorityOnly = tab === 'priority';
  const showValue = showKeyOf(filter.unread, filter.snoozed);
  const loaded = q.data?.pages.flatMap((p) => p.items) ?? [];
  const priorityCount = loaded.filter((n) => isPriority(n.kind, pk)).length;
  const items = tab === 'all' ? byPriority(loaded, pk) : loaded.filter((n) => inTab(tab, n.kind, pk));
  const pickTab = (x: InboxTab) => setF({ tab: x === cfg.default_tab ? '' : x, priority: '' });
  const unread = q.data?.pages[0]?.unread_count ?? 0;
  const taskId = sp.get('task');
  const fail = (e: unknown) => toast(errText(e, t), 'err');

  const today = tripoliToday();
  const later = (n: Notification) => ops.snooze.mutate({ id: n.id, until: snoozeDate(tri.later, today) }, { onSuccess: () => toast(t('inbox.later_ok')), onError: fail });
  const done = (n: Notification) => { if (!n.read_at) ops.mark.mutate({ id: n.id, read: true }, { onError: fail }); };
  const flip = (id: string) => setPicked((c) => { const x = new Set(c); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const confirmBulk = useBulkConfirm();
  const bulk = (what: 'done' | 'later' | 'unread') => confirmBulk.guard(picked.size, () => { void runBulk(what); }, t(what === 'done' ? 'inbox.done' : what === 'later' ? 'inbox.later' : 'inbox.mark_unread'));
  const runBulk = async (what: 'done' | 'later' | 'unread') => {
    const rows = items.filter((n) => picked.has(n.id));
    const res = await Promise.allSettled(rows.map((n) => (what === 'later' ? ops.snooze.mutateAsync({ id: n.id, until: snoozeDate(tri.later, today) }) : ops.mark.mutateAsync({ id: n.id, read: what === 'done' }))));
    const bad = res.filter((x) => x.status === 'rejected').length;
    toast(t('inbox.bulk_result', { done: res.length - bad, failed: bad }), bad ? 'err' : 'ok');
    setPicked(new Set());
  };
  const rowKey = (n: Notification) => (e: React.KeyboardEvent<HTMLLIElement>) => {
    if (!tri.keys || e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const nextRow = () => { const nx = stepRow(rowsOf(e.currentTarget), e.currentTarget, 1); if (nx && nx !== e.currentTarget) { nx.tabIndex = -1; nx.focus(); } };
    if (k === 'd') { e.preventDefault(); done(n); nextRow(); }
    else if (k === 'l') { e.preventDefault(); later(n); nextRow(); }
    else if (k === 'u') { e.preventDefault(); ops.mark.mutate({ id: n.id, read: !n.read_at }, { onError: fail }); }
  };
  const open = (n: Notification) => {
    if (!n.read_at) ops.mark.mutate({ id: n.id, read: true });
    const to = notificationTarget(n);
    if (to) nav(to);
  };
  const onMark = (n: Notification, read: boolean) => ops.mark.mutate({ id: n.id, read }, { onError: fail });
  const onSnooze = (n: Notification, until: string | null) => ops.snooze.mutate({ id: n.id, until }, { onSuccess: () => toast(t(until ? 'inbox.snoozed_ok' : 'inbox.unsnoozed_ok')), onError: fail });
  const isLoading = view === 'grouped' ? qg.isLoading : q.isLoading;
  const isError = view === 'grouped' ? qg.isError : q.isError;
  const refetch = () => void (view === 'grouped' ? qg.refetch() : q.refetch());
  const serverGroups = view === 'grouped' ? (qg.data?.groups ?? []).filter((g) => tab === 'all' ? true : g.items.some((n) => inTab(tab, n.kind, pk))) : [];
  const flatGroups = groupInbox(items, groupBy === 'kind' ? 'kind' : 'none');
  const rowTriage = { picked, onFlip: flip, onDone: done, onLater: later, onKey: rowKey, keys: tri.keys, later: tri.later };
  const isEmpty = view === 'grouped' ? serverGroups.length === 0 : !items.length;

  return (
    <div data-testid="page-inbox">
      <PageHeader title={t('inbox.title')} subtitle={t('inbox.subtitle')} context={<span className="chip bg-accentSoft text-accentText" data-testid="inbox-unread">{t('inbox.unread_n', { count: unread })}</span>} />
      {cfg.tabs_enabled && (
        <div role="group" aria-label={t('inbox.tabs')} className="mb-2 flex flex-wrap gap-1" data-testid="inbox-tabs">
          {INBOX_TABS.map((x) => {
            const n = x === 'all' ? loaded.length : loaded.filter((m) => inTab(x, m.kind, pk)).length;
            return (
              <button key={x} type="button" aria-pressed={tab === x} data-testid={x === 'priority' ? 'inbox-priority-only' : `inbox-tab-${x}`} onClick={() => (x === 'priority' && tab === 'priority' ? pickTab('all') : pickTab(x))}
                className={`btn px-3 py-1.5 text-sm ${tab === x ? 'bg-accentSoft font-semibold text-accentText' : ''}`}>
                {x === 'priority' && <Flag size={14} aria-hidden />}{t(`inbox.tab_${x}`)}
                {n > 0 && <span className="chip bg-card2" data-testid={`inbox-tab-count-${x}`}>{n}</span>}
              </button>
            );
          })}
        </div>
      )}
      <Toolbar
        settings="inbox"
        filters={<>
          <label className="flex items-center gap-1 text-sm"><span className="text-mute">{t('inbox.group_by')}</span>
            <select className="input w-auto" data-testid="inbox-group" value={groupBy} onChange={(e) => setF({ group: e.target.value === defaultGroup ? '' : e.target.value, view: '' })}>
              {(['record', 'kind', 'none'] as const).map((k) => <option key={k} value={k}>{t(`inbox.group_${k}`)}</option>)}
            </select>
          </label>
          <SavedViews<Record<string, unknown>> screen="inbox" value={{ unread: filter.unread ? '1' : '', snoozed: filter.snoozed === 'hide' ? '' : filter.snoozed, kind: filter.kind, tab: tabParam ?? '' }} empty={{ unread: '', snoozed: '', kind: '', tab: '' }}
            onApply={(v) => setF({ unread: String(v.unread ?? ''), snoozed: String(v.snoozed ?? ''), kind: String(v.kind ?? ''), tab: String(v.tab ?? ''), priority: '' })} />
          <label className="flex items-center gap-1 text-sm"><span className="text-mute">{t('inbox.show')}</span>
            <select className="input w-auto" data-testid="inbox-show" value={showValue} onChange={(e) => { const m = SHOW[e.target.value as ShowKey]; setF({ unread: m.unread ? '1' : '', snoozed: m.snoozed === 'hide' ? '' : m.snoozed }); }}>
              {(Object.keys(SHOW) as ShowKey[]).map((k) => <option key={k} value={k}>{t(`inbox.show_${k}`)}</option>)}
            </select>
          </label>
          {!cfg.tabs_enabled && <button type="button" className={`btn ${priorityOnly ? 'bg-accentSoft font-semibold text-accentText' : ''}`} aria-pressed={priorityOnly} data-testid="inbox-priority-only" onClick={() => setF({ priority: priorityOnly ? '' : '1' })}>
            <Flag size={14} aria-hidden />{t('inbox.priority_only')}{priorityCount > 0 && <span className="chip bg-card2" data-testid="inbox-priority-count">{priorityCount}</span>}
          </button>}
          {filter.kind && <span className="chip bg-accentSoft text-accentText" data-testid="inbox-kind-chip">{t('inbox.kind')}: {t(`inbox.kind_${filter.kind}`, { defaultValue: filter.kind })}<button type="button" className="ms-1" aria-label={t('inbox.kind_clear')} data-testid="inbox-kind-clear" onClick={() => setF({ kind: '' })}><X size={12} aria-hidden /></button></span>}
        </>}
        primary={<button type="button" className="btn btn-primary" data-testid="inbox-read-all" disabled={unread === 0 || ops.readAll.isPending} onClick={() => ops.readAll.mutate(undefined, { onSuccess: () => toast(t('inbox.all_read')), onError: fail })}><CheckCheck size={16} aria-hidden />{t('top.mark_all_read')}</button>}
      />
      {isLoading ? <LoadingSkeleton testid="inbox-loading" />
        : isError ? <ErrorState onRetry={refetch} testid="inbox-error" />
        : isEmpty ? <EmptyState testid="inbox-empty" title={t(priorityOnly ? 'inbox.empty_priority' : tab !== 'all' ? 'inbox.empty_tab' : filter.unread ? 'inbox.empty_unread' : 'inbox.empty')} hint={t(view === 'grouped' ? 'inbox.grouped_hint' : 'inbox.empty_hint')} />
        : (
          <>
          {picked.size > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-accentSoft p-2" role="toolbar" aria-label={t('inbox.bulk')} data-testid="inbox-bulk-bar">
              {confirmBulk.dialog}
              <span className="flex-1 text-sm font-semibold">{t('inbox.selected_n', { count: picked.size })}</span>
              <Tip text={t('inbox.bulk_done_tip')}><button type="button" className="btn" data-testid="inbox-bulk-done" onClick={() => void bulk('done')}><Check size={14} aria-hidden />{t('inbox.done')}</button></Tip>
              <Tip text={t('inbox.bulk_later_tip')}><button type="button" className="btn" data-testid="inbox-bulk-later" onClick={() => void bulk('later')}><Clock3 size={14} aria-hidden />{t('inbox.later')}</button></Tip>
              <Tip text={t('inbox.bulk_unread_tip')}><button type="button" className="btn" data-testid="inbox-bulk-unread" onClick={() => void bulk('unread')}><EyeOff size={14} aria-hidden />{t('inbox.mark_unread')}</button></Tip>
              <button type="button" className="btn" data-testid="inbox-bulk-clear" onClick={() => setPicked(new Set())}>{t('inbox.clear_selection')}</button>
            </div>
          )}
          <label className="mb-1 flex items-center gap-2 px-1 text-sm"><input type="checkbox" data-testid="inbox-select-all" checked={picked.size > 0 && picked.size === items.length} onChange={() => setPicked(picked.size === items.length ? new Set() : new Set(items.map((n) => n.id)))} />{t('inbox.select_all')}</label>
          {view === 'grouped' ? (
            <InboxGroups groups={serverGroups} priorityKinds={pk} markPending={ops.mark.isPending} onOpen={open} onMark={onMark} onSnooze={onSnooze} triage={rowTriage} />
          ) : (
            <ul className="card divide-y divide-line" data-testid="inbox-list">
              {flatGroups.map((g) => (
                <Fragment key={g.key}>
                  {g.kind === 'kind' && <li role="presentation" className="bg-card2 px-3 py-1.5 text-xs font-semibold text-mute" data-testid={`inbox-group-${g.key}`}>{t(`inbox.kind_${g.entity}`, { defaultValue: g.entity })} · {t('inbox.group_count', { count: g.items.length })}</li>}
                  {g.items.map((n) => (
                    <InboxRow key={n.id} n={n} priorityKinds={pk} markPending={ops.mark.isPending} onOpen={open} onMark={onMark} onSnooze={onSnooze} triage={rowTriage} />
                  ))}
                </Fragment>
              ))}
            </ul>
          )}
          </>
        )}
      {view === 'flat' && q.hasNextPage && <div className="mt-3 text-center"><button className="btn" data-testid="inbox-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('inbox.more')}</button></div>}
      <TaskDrawer taskId={taskId} onClose={() => setF({ task: '' })} />
    </div>
  );
}
