import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FormDialog } from '@/components/FormDialog';
import { useEntityRelated, type EntityKind, type EntityRelatedGroup } from '@/api/entityRelated';

/** 0.15.904: the records linked to a site, company, task, snag, document or warehouse item, read from the links that already exist (one reader on the
 *  server, nothing stored). It reuses the layout of the register's Related records panel and is shown only when there is something to show; a group the
 *  caller may not read is not sent, so nothing of it appears here. */
function Groups({ groups }: { groups: EntityRelatedGroup[] }) {
  const { t } = useTranslation();
  return (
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
  );
}

/** LH-9: opens the page of a record of any kind (/entities/:kind/:id), where everything linked to it is shown. */
export function OpenEntityPageLink({ kind, id, testid, className = 'btn' }: { kind: string; id: string; testid: string; className?: string }) {
  const { t } = useTranslation();
  return <Link className={className} data-testid={testid} to={`/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`}>{t('entityPage.open_page')}</Link>;
}

export function EntityRelated({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const q = useEntityRelated(kind, id);
  const groups = q.data ?? [];
  if (q.isError || groups.length === 0) return null;
  return (
    <section aria-label={t('related.title')} data-testid={`entity-related-${kind}`} className="my-3 space-y-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t('related.title')}</h3>
        <OpenEntityPageLink kind={kind} id={id} testid={`entity-page-open-${kind}`} className="text-sm underline" />
      </div>
      <Groups groups={groups} />
    </section>
  );
}

function EntityRelatedBody({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const q = useEntityRelated(kind, id);
  if (q.isLoading) return <p className="text-mute">{t('common.loading')}</p>;
  if (q.isError) return <p className="text-mute" data-testid="entity-related-error">{t('related.error')}</p>;
  if (!q.data?.length) return <p className="text-mute" data-testid="entity-related-empty">{t('related.empty')}</p>;
  return <div className="text-sm" data-testid={`entity-related-${kind}`}><Groups groups={q.data} /></div>;
}

/** A "Related" button for a row of a list (snag, document, warehouse item): the panel is read only when it is opened, so a list does not fire one call per row. */
export function EntityRelatedButton({ kind, id, testid }: { kind: EntityKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" data-testid={testid} onClick={() => setOpen(true)}>{t('related.open')}</button>
      <OpenEntityPageLink kind={kind} id={id} testid={`${testid}-page`} />
      {open && (
        <FormDialog open wide withReason={false} title={t('related.title')} testid={`${testid}-dialog`} onClose={() => setOpen(false)} onSubmit={() => setOpen(false)} submitLabel={t('common.close')}>
          <EntityRelatedBody kind={kind} id={id} />
        </FormDialog>
      )}
    </>
  );
}
