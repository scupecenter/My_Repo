import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSiteGraph } from '@/api/p4c';

/** L-A6: the sites that share a contractor company or a PO/WO number with this site. Read when opened (it joins tasks and Procurement records). */
export function SiteGraph({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const q = useSiteGraph(siteId, open);
  const d = q.data;
  const sites = (g: { sites: { site_id: string; site_code: string; count: number }[] }) => g.sites.map((s) => (
    <Link key={s.site_id} className="mono me-3 underline" to={`/sites/${s.site_id}`}>{s.site_code} ({s.count})</Link>
  ));
  return (
    <section aria-label={t('graph.title')} data-testid="site-graph" className="my-3 space-y-2 text-sm">
      <button type="button" className="btn" data-testid="site-graph-open" aria-expanded={open} onClick={() => setOpen(!open)}>{t('graph.title')}</button>
      {open && q.isLoading && <p className="text-mute">{t('common.loading')}</p>}
      {open && q.isError && <p role="alert" className="text-mute">{t('graph.error')}</p>}
      {open && d && d.companies.length === 0 && d.orders.length === 0 && <p className="text-mute" data-testid="site-graph-empty">{t('graph.empty')}</p>}
      {open && d && d.companies.length > 0 && (
        <div data-testid="site-graph-companies"><div className="text-mute">{t('graph.companies')}</div>
          <ul className="ms-3 space-y-1">{d.companies.map((c) => <li key={c.company_id}><b>{c.name ?? t('graph.company')}</b>: {sites(c)}</li>)}</ul></div>
      )}
      {open && d && d.orders.length > 0 && (
        <div data-testid="site-graph-orders"><div className="text-mute">{t('graph.orders')}</div>
          <ul className="ms-3 space-y-1">{d.orders.map((o) => <li key={o.order_no}><b className="mono">{o.order_no}</b>: {sites(o)}</li>)}</ul></div>
      )}
    </section>
  );
}
