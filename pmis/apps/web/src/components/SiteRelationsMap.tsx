import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useSiteRelations } from '@/api/p4c';
import { LoadingSkeleton } from '@/components/States';

/**
 * L8: the relations map of a site, drawn from the declared links (register_links, register_table_links and warehouse item fields) and the records of the site. One row per link: source register,
 * link field, target register, how many records hold a link and how many are broken. Read only; nothing is stored. A broken count opens the link settings.
 */
export function SiteRelationsMap({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const q = useSiteRelations(siteId);
  if (q.isLoading) return <LoadingSkeleton rows={3} testid="site-relations-loading" />;
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  if (q.isError) return <p role="alert" className="text-lateInk" data-testid="site-relations-error">{t('site.relations_failed')}</p>;
  const { nodes, edges } = q.data ?? { nodes: [], edges: [] };
  const name = (key: string, e?: { to_name_en?: string; to_name_ar?: string }) => { if (e?.to_name_en) return (i18n.language === 'ar' && e.to_name_ar) || e.to_name_en; const n = nodes.find((x) => x.register_key === key); return n ? ((i18n.language === 'ar' && n.name_ar) || n.name_en) : key; };
  return (
    <section className="card space-y-2 p-3" data-testid="site-relations">
      <h3 className="font-semibold">{t('site.relations_title')}</h3>
      <p className="text-sm text-mute">{t('site.relations_hint')}</p>
      {edges.length === 0 ? <p className="text-mute" data-testid="site-relations-none">{t('site.relations_none')}</p> : (
        <ul className="space-y-1 text-sm">
          {edges.map((e) => (
            <li key={`${e.from}-${e.field}`} className="flex flex-wrap items-center gap-2" data-testid={`site-relations-edge-${e.from}-${e.field}`}>
              <span className="font-semibold">{name(e.from)}</span>
              <span className="text-mute">→ {e.field} →</span>
              <span className="font-semibold">{name(e.to, e)}</span>
              <span className="chip" data-testid={`site-relations-rows-${e.from}-${e.field}`}>{t('site.relations_rows', { rows: e.rows, broken: e.broken })}</span>
              {e.broken > 0 && <Link className="chip bg-lateBg text-lateInk underline" to="/settings/registers/columns" data-testid={`site-relations-broken-${e.from}-${e.field}`}>{t('site.relations_open')}</Link>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
