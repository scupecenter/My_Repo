import { ExternalLink } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { useSite, useSites, type SiteFilters } from '@/api/sites';
import { useUiFeatures } from '@/api/uiFeatures';
import { ListDetail } from './ListDetail';
import { SiteSummaryStrip } from './SiteSummaryStrip';
import { EmptyState, ErrorState, LoadingSkeleton } from './States';

function Pane({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const q = useSite(id);
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} testid="sites-ld-pane-error" />;
  if (q.isLoading || !q.data) return <LoadingSkeleton testid="sites-ld-pane-loading" />;
  const s = q.data;
  const nm = (i18n.language === 'ar' && s.name_ar) || s.name;
  return (
    <div className="space-y-2" data-testid="sites-ld-detail">
      <h2 className="text-lg font-bold">{s.site_code} <span className="font-normal text-mute">{nm}</span></h2>
      <SiteSummaryStrip site={s} />
      <Link className="btn inline-flex items-center gap-1" to={`/sites/${s.id}`} data-testid="sites-ld-open"><ExternalLink size={14} aria-hidden />{t('listDetail.open_site')}</Link>
    </div>
  );
}

/** V-3: the Sites list and detail layout. The same filters and the same rows as the list (the Sites endpoint, so the same region scope); the detail is the site's own summary. Read only. */
export function SitesListDetail({ filters }: { filters: SiteFilters }) {
  const { t, i18n } = useTranslation();
  const ui = useUiFeatures();
  const [sp, setSp] = useSearchParams();
  const q = useSites(filters);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const items = useMemo(() => rows.map((r) => ({
    id: r.id, title: `${r.site_code} ${(i18n.language === 'ar' && r.name_ar) || r.name}`, sub: r.current_milestone ?? undefined,
    badge: (r.late_task_count ?? 0) > 0 ? <span className="chip bg-lateBg text-lateInk">{t('siteSummary.late', { n: r.late_task_count })}</span> : undefined,
  })), [rows, t, i18n.language]);
  const sel = sp.get('ld') ?? '';
  const select = (id: string) => setSp((p) => { const n = new URLSearchParams(p); if (id) n.set('ld', id); else n.delete('ld'); return n; }, { replace: true });
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} testid="sites-ld-error" />;
  if (q.isLoading) return <LoadingSkeleton testid="sites-ld-loading" />;
  if (!items.length) return <EmptyState testid="sites-ld-empty" title={t('sites.empty')} />;
  return <ListDetail testid="sites-ld" items={items} selected={sel} onSelect={select} detail={(id) => <Pane id={id} />} width={ui.list_detail?.width ?? 'medium'} openFirst={ui.list_detail?.open_first === true}
    footer={q.hasNextPage ? <button type="button" className="btn m-2" data-testid="sites-ld-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('siteMaster.more')}</button> : undefined} />;
}
