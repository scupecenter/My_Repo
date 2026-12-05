import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '@/api/documents';
import { useSiteSnags } from '@/api/qc';
import { buildTimeline, type TimelineKind } from '@/lib/siteTimeline';
import { ApiError } from '@/api/client';
import { EMPTY_FILTER, useAuditLog } from '@/api/logs';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { EmptyState, ErrorState, LoadingSkeleton, NoPermission } from '@/components/States';

/**
 * Site Master activity stream: the Audit Log rows of this one site, newest first. It reads the existing Audit Log endpoint, so the server's own
 * scope rules decide what the person sees (a person without Audit Log rights gets the no-permission notice). Nothing new is read or stored.
 */
const TIMELINE_CAP = 200;
const KINDS: TimelineKind[] = ['audit', 'snag_raised', 'snag_closed', 'document'];

/** LNK-S1: the merged timeline (audit rows plus snags and documents of the site), with a switch back to the audit table. */
export function SiteActivity({ siteId, siteCode }: { siteId: string; siteCode: string }) {
  const { t } = useTranslation();
  const [view, setView] = useState<'merged' | 'audit'>('merged');
  return (
    <div className="space-y-2">
      <div role="group" aria-label={t('siteActivity.view')} className="flex gap-2 text-sm" data-testid="site-activity-views">
        {(['merged', 'audit'] as const).map((v) => (
          <button key={v} type="button" className={`btn min-h-8 text-xs ${view === v ? 'font-semibold' : ''}`} aria-pressed={view === v} data-testid={`site-activity-view-${v}`} onClick={() => setView(v)}>{t(`siteActivity.view_${v}`)}</button>
        ))}
      </div>
      {view === 'merged' ? <SiteTimeline siteId={siteId} siteCode={siteCode} /> : <SiteAuditActivity siteId={siteId} siteCode={siteCode} />}
    </div>
  );
}

function SiteTimeline({ siteId, siteCode }: { siteId: string; siteCode: string }) {
  const { t } = useTranslation();
  const audit = useAuditLog({ ...EMPTY_FILTER, site: { id: siteId, code: siteCode } });
  const snags = useSiteSnags(siteId);
  const docs = useDocuments({ site_id: siteId });
  const [kind, setKind] = useState<TimelineKind | 'all'>('all');
  if (audit.isLoading || snags.isLoading || docs.isLoading) return <LoadingSkeleton testid="site-activity-loading" />;
  const events = buildTimeline({ audit: audit.isError ? [] : audit.items, snags: snags.data?.items ?? [], documents: docs.data ?? [] });
  // a source that answered 401/403/404 is hidden by permission; any other failure (network, server) is an error the user can retry
  const denied = (e: unknown): boolean => e instanceof ApiError && [401, 403, 404].includes(e.status);
  const srcs = [
    { q: audit, name: t('siteActivity.src_audit') }, { q: snags, name: t('siteActivity.src_snags') }, { q: docs, name: t('siteActivity.src_documents') },
  ].filter((s) => s.q.isError);
  const missing = srcs.filter((s) => denied(s.q.error)).map((s) => s.name);
  const failed = srcs.filter((s) => !denied(s.q.error)).map((s) => s.name);
  // the snags and documents are read up to 200 each: say so when the list is cut
  const cut = [(snags.data?.items.length ?? 0) >= TIMELINE_CAP && t('siteActivity.src_snags'), (docs.data?.length ?? 0) >= TIMELINE_CAP && t('siteActivity.src_documents')].filter(Boolean);
  const shown = kind === 'all' ? events : events.filter((e) => e.kind === kind);
  return (
    <section data-testid="site-activity" className="space-y-2">
      <div className="flex flex-wrap gap-1 text-xs" data-testid="site-timeline-kinds">
        {(['all', ...KINDS] as const).map((k) => <button key={k} type="button" className={`chip border border-line ${kind === k ? 'font-semibold' : ''}`} aria-pressed={kind === k} data-testid={`site-timeline-kind-${k}`} onClick={() => setKind(k)}>{t(`siteActivity.kind_${k}`)}</button>)}
      </div>
      {missing.length > 0 && <p className="text-xs text-mute" data-testid="site-timeline-missing">{t('siteActivity.missing', { sources: missing.join(', ') })}</p>}
      {failed.length > 0 && (
        <p className="text-xs text-lateInk" role="alert" data-testid="site-timeline-failed">
          {t('siteActivity.failed', { sources: failed.join(', ') })}{' '}
          <button type="button" className="underline" data-testid="site-timeline-retry" onClick={() => { for (const s of srcs) if (!denied(s.q.error)) void s.q.refetch(); }}>{t('siteActivity.retry')}</button>
        </p>
      )}
      {cut.length > 0 && <p className="text-xs text-mute" data-testid="site-timeline-cut">{t('siteActivity.cut', { sources: cut.join(', '), count: TIMELINE_CAP })}</p>}
      {shown.length === 0 ? <EmptyState testid="site-activity-empty" title={t('siteActivity.empty')} /> : (
        <ul className="divide-y divide-line text-sm" data-testid="site-timeline">
          {shown.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 py-1" data-testid="site-timeline-item" data-kind={e.kind}>
              <span className="tnum text-mute" dir="ltr">{new Date(e.at).toLocaleString()}</span>
              <span className="chip border border-line">{t(`siteActivity.kind_${e.kind}`)}</span>
              <span>{e.label}</span>
              {e.who && <b>{e.who}</b>}
            </li>
          ))}
        </ul>
      )}
      {audit.hasNextPage && <button type="button" className="btn min-h-8 text-xs" data-testid="site-timeline-more" onClick={() => void audit.fetchNextPage()}>{t('siteActivity.more')}</button>}
    </section>
  );
}

function SiteAuditActivity({ siteId, siteCode }: { siteId: string; siteCode: string }) {
  const { t } = useTranslation();
  const q = useAuditLog({ ...EMPTY_FILTER, site: { id: siteId, code: siteCode } });
  if (q.isLoading) return <LoadingSkeleton testid="site-activity-loading" />;
  if (q.error instanceof ApiError && q.error.status === 403) return <NoPermission testid="site-activity-forbidden" />;
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} testid="site-activity-error" />;
  if (!q.items.length) return <EmptyState testid="site-activity-empty" title={t('siteActivity.empty')} />;
  type Row = (typeof q.items)[number];
  const cols: StdCol<Row>[] = [
    { id: 'at', label: t('siteActivity.c_at'), w: 190, pinned: true, text: (r) => new Date(r.at).toLocaleString(), cell: (r) => <span className="tnum" dir="ltr">{new Date(r.at).toLocaleString()}</span> },
    { id: 'actor', label: t('siteActivity.c_actor'), w: 200, text: (r) => r.actor?.display_name ?? t('siteActivity.system'), cell: (r) => <b>{r.actor?.display_name ?? t('siteActivity.system')}</b> },
    { id: 'action', label: t('siteActivity.c_action'), w: 240, text: (r) => r.action, cell: (r) => <span className="chip border border-line">{r.action}</span> },
    { id: 'entity', label: t('siteActivity.c_entity'), w: 180, text: (r) => r.entity_type, cell: (r) => <span className="text-mute">{r.entity_type}</span> },
  ];
  return (
    <section data-testid="site-activity">
      <StandardTable screen="site-activity" testid="site-activity-table" cols={cols} rows={q.items} rowId={(r) => String(r.id)} rowTestId={() => 'site-activity-item'} exportName="site-activity"
        hasMore={q.hasNextPage} onMore={() => void q.fetchNextPage()} loadingMore={q.isFetchingNextPage} noun="items" />
    </section>
  );
}
