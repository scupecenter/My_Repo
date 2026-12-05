import { CheckCheck, Flag, X } from 'lucide-react';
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
import { notificationTarget } from '@/lib/x';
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
  /** FT-11 (0.15.4254): grouped is the default view — one row per source record; flat is the old list. Only the shown view fetches. */
  const view = sp.get('view') === 'flat' ? 'flat' : 'grouped';
  const q = useInbox(filter, view === 'flat');
  const qg = useGroupedInbox(filter, view === 'grouped');
  const ops = useNotificationOps();
  const { inbox: cfg } = useUiFeatures();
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
  const groups = view === 'grouped' ? (qg.data?.groups ?? []).filter((g) => tab === 'all' ? true : g.items.some((n) => inTab(tab, n.kind, pk))) : [];
  const isEmpty = view === 'grouped' ? groups.length === 0 : !items.length;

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
          <div role="group" aria-label={t('inbox.view')} className="flex gap-1" data-testid="inbox-view">
            {(['grouped', 'flat'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} data-testid={`inbox-view-${v}`} onClick={() => setF({ view: v === 'grouped' ? '' : 'flat' })}
                className={`btn px-3 py-1.5 text-sm ${view === v ? 'bg-accentSoft font-semibold text-accentText' : ''}`}>{t(`inbox.${v}`)}</button>
            ))}
          </div>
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
        : view === 'grouped' ? (
          <InboxGroups groups={groups} priorityKinds={pk} markPending={ops.mark.isPending} onOpen={open} onMark={onMark} onSnooze={onSnooze} />
        ) : (
          <ul className="card divide-y divide-line" data-testid="inbox-list">
            {items.map((n) => (
              <InboxRow key={n.id} n={n} priorityKinds={pk} markPending={ops.mark.isPending} onOpen={open} onMark={onMark} onSnooze={onSnooze} />
            ))}
          </ul>
        )}
      {view === 'flat' && q.hasNextPage && <div className="mt-3 text-center"><button className="btn" data-testid="inbox-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('inbox.more')}</button></div>}
      <TaskDrawer taskId={taskId} onClose={() => setF({ task: '' })} />
    </div>
  );
}
