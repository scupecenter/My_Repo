import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useEntityPage, type EntityPageLinkGroup, type EntityPageRelatedGroup } from '@/api/entityPage';
import { QueryFallback } from '@/components/States';

function Items({ items }: { items: { id: string; title: string; state: string | null; href: string | null }[] }) {
  const { t } = useTranslation();
  return (
    <ul className="ms-3 space-y-1">
      {items.map((i) => (
        <li key={i.id} className="flex flex-wrap gap-x-3">
          {i.href ? <Link className="mono underline" to={i.href}>{i.title}</Link> : <span className="mono">{i.title}</span>}
          {i.state && <span className="text-mute">{t(`regState.${i.state}`, { defaultValue: i.state })}</span>}
        </li>
      ))}
    </ul>
  );
}
function Counts({ open, overdue, last }: { open: number | null; overdue: number | null; last: string | null }) {
  const { t, i18n } = useTranslation();
  if (open === null) return null;
  return (
    <>
      , {t('entityPage.open_count', { count: open })}
      {overdue !== null && overdue > 0 && <>, <span className="text-bad" data-testid="entity-page-overdue">{t('entityPage.overdue_count', { count: overdue })}</span></>}
      {last && <>, {t('entityPage.last_activity', { date: new Date(last).toLocaleDateString(i18n.language) })}</>}
    </>
  );
}

/** LH-9: the page of any kind of record in the entity catalogue (/entities/:kind/:id). Everything it shows comes from one server read that applies the rules of the link store and of the related panel. */
export function EntityPage() {
  const { t, i18n } = useTranslation();
  const { kind = '', id = '' } = useParams();
  const q = useEntityPage(kind, id);
  if (!q.data) return <section className="card p-4" data-testid="entity-page"><QueryFallback queries={[q]} testid="entity-page-loading" /></section>;
  const p = q.data;
  const kindName = (i18n.language === 'ar' && p.kind_name_ar) || p.kind_name_en;
  const linkTitle = (g: EntityPageLinkGroup) => `${t(`entityPage.kind.${g.kind}`, { defaultValue: g.register_key ?? g.kind })}`;
  const relTitle = (g: EntityPageRelatedGroup) => (g.group === 'register' ? t(`related.register.${g.register_key}`, { defaultValue: g.register_key ?? '' }) : t(`related.group.${g.group}`));
  return (
    <section className="space-y-4" data-testid="entity-page">
      <header>
        <div className="text-sm text-mute" data-testid="entity-page-kind">{kindName}</div>
        <h1 className="text-xl font-bold" data-testid="entity-page-title">{p.label}</h1>
        {p.state && <div className="text-sm text-mute">{t(`regState.${p.state}`, { defaultValue: p.state })}</div>}
        {p.href && <Link className="text-sm underline" to={p.href}>{t('entityPage.open_record')}</Link>}
      </header>
      <section aria-labelledby="ep-links" className="space-y-2" data-testid="entity-page-links">
        <h2 id="ep-links" className="font-semibold">{t('entityPage.links', { count: p.link_total })}</h2>
        {p.link_groups.length === 0 && <p className="text-sm text-mute">{t('entityPage.no_links')}</p>}
        <ul className="space-y-2 text-sm">
          {p.link_groups.map((g) => (
            <li key={`${g.kind}-${g.register_key ?? ''}`} data-testid={`entity-page-link-group-${g.kind}${g.register_key ? `-${g.register_key}` : ''}`}>
              <div className="text-mute">{linkTitle(g)} ({g.count}<Counts open={g.open} overdue={g.overdue} last={g.last_activity} />)</div>
              <Items items={g.items.map((i) => ({ id: `${i.link_type}-${i.direction}-${i.id}`, title: i.label, state: i.state, href: i.href }))} />
            </li>
          ))}
        </ul>
        {p.hidden > 0 && <p className="text-xs text-mute" data-testid="entity-page-hidden">{t('entityPage.hidden', { count: p.hidden })}</p>}
      </section>
      {p.related.length > 0 && (
        <section aria-labelledby="ep-related" className="space-y-2 text-sm" data-testid="entity-page-related">
          <h2 id="ep-related" className="font-semibold">{t('related.title')}</h2>
          <ul className="space-y-2">
            {p.related.map((g) => (
              <li key={`${g.group}-${g.register_key ?? ''}`}>
                <div className="text-mute">{relTitle(g)} ({g.truncated ? `${g.count}+` : g.count}<Counts open={g.open} overdue={g.overdue} last={g.last_activity} />)</div>
                <Items items={g.items} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
