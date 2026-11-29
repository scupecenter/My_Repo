import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useEntityRelated, type EntityKind } from '@/api/entityRelated';

/** 0.15.904: the records linked to a site, company, task, snag, document or warehouse item, read from the links that already exist (one reader on the
 *  server, nothing stored). It reuses the layout of the register's Related records panel and is shown only when there is something to show; a group the
 *  caller may not read is not sent, so nothing of it appears here. */
export function EntityRelated({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const q = useEntityRelated(kind, id);
  const groups = q.data ?? [];
  if (q.isError || groups.length === 0) return null;
  return (
    <section aria-label={t('related.title')} data-testid={`entity-related-${kind}`} className="my-3 space-y-2 text-sm">
      <h3 className="font-semibold">{t('related.title')}</h3>
      <ul className="space-y-2">
        {groups.map((g) => (
          <li key={`${g.group}-${g.register_key ?? ''}`} data-testid={`entity-related-group-${g.group}${g.register_key ? `-${g.register_key}` : ''}`}>
            <div className="text-mute">
              {g.group === 'register' ? t(`related.register.${g.register_key}`, { defaultValue: g.register_key ?? '' }) : t(`related.group.${g.group}`)}
              {' '}({g.truncated ? `${g.count}+` : g.count})
            </div>
            <ul className="ms-3 space-y-1">
              {g.items.map((i) => (
                <li key={i.id} className="flex flex-wrap gap-x-3">
                  {i.href ? <Link className="mono underline" to={i.href}>{i.title}</Link> : <span className="mono">{i.title}</span>}
                  {i.state && <span className="text-mute">{t(`regState.${i.state}`, { defaultValue: i.state })}</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
