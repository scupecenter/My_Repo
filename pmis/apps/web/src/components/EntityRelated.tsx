import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FormDialog } from '@/components/FormDialog';
import { useEntityRelated, useEntityRelatedGroup, type EntityKind, type EntityRelatedGroup } from '@/api/entityRelated';
import { LoadingSkeleton } from '@/components/States';

/** 0.15.904: the records linked to a site, company, task, snag, document or warehouse item, read from the links that already exist (one reader on the
 *  server, nothing stored). It reuses the layout of the register's Related records panel and is shown only when there is something to show; a group the
 *  caller may not read is not sent, so nothing of it appears here. */
function GroupItem({ kind, id, g }: { kind: EntityKind; id: string; g: EntityRelatedGroup }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const full = useEntityRelatedGroup(kind, id, g.group, g.register_key, all);
  const items = all && full.data ? full.data.items : g.items;
  return (
    <>
      <ul className="ms-3 space-y-1">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap gap-x-3">
            {i.href ? <Link className="mono underline" to={i.href}>{i.title}</Link> : <span className="mono">{i.title}</span>}
            {i.state && <span className="text-mute">{t(`regState.${i.state}`, { defaultValue: i.state })}</span>}
          </li>
        ))}
      </ul>
      {!all && g.count > g.items.length && (
        <button type="button" className="ms-3 text-xs underline" data-testid={`entity-related-all-${g.group}${g.register_key ? `-${g.register_key}` : ''}`} onClick={() => setAll(true)}>{t('related.show_all')}</button>
      )}
      {all && full.isLoading && <p className="ms-3 text-mute">{t('common.loading')}</p>}
      {all && full.isError && <p className="ms-3 text-mute">{t('related.error')}</p>}
    </>
  );
}

function Groups({ kind, id, groups }: { kind: EntityKind; id: string; groups: EntityRelatedGroup[] }) {
  const { t } = useTranslation();
  return (
    <ul className="space-y-2">
      {groups.map((g) => (
        <li key={`${g.group}-${g.register_key ?? ''}`} data-testid={`entity-related-group-${g.group}${g.register_key ? `-${g.register_key}` : ''}`}>
          <div className="text-mute">
            {g.group === 'register' ? t(`related.register.${g.register_key}`, { defaultValue: g.register_key ?? '' }) : t(`related.group.${g.group}`)}
            {' '}({g.truncated ? `${g.count}+` : g.count})
          </div>
          <GroupItem kind={kind} id={id} g={g} />
        </li>
      ))}
    </ul>
  );
}

export function EntityRelated({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const q = useEntityRelated(kind, id);
  const groups = q.data ?? [];
  if (q.isError || groups.length === 0) return null;
  return (
    <section aria-label={t('related.title')} data-testid={`entity-related-${kind}`} className="my-3 space-y-2 text-sm">
      <h3 className="font-semibold">{t('related.title')}</h3>
      <Groups kind={kind} id={id} groups={groups} />
    </section>
  );
}

function EntityRelatedBody({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const q = useEntityRelated(kind, id);
  if (q.isLoading) return <LoadingSkeleton rows={3} />;
  if (q.isError) return <p className="text-mute" data-testid="entity-related-error">{t('related.error')}</p>;
  if (!q.data?.length) return <p className="text-mute" data-testid="entity-related-empty">{t('related.empty')}</p>;
  return <div className="text-sm" data-testid={`entity-related-${kind}`}><Groups kind={kind} id={id} groups={q.data} /></div>;
}

/** A "Related" button for a row of a list (snag, document, warehouse item): the panel is read only when it is opened, so a list does not fire one call per row. */
export function EntityRelatedButton({ kind, id, testid }: { kind: EntityKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" data-testid={testid} onClick={() => setOpen(true)}>{t('related.open')}</button>
      {open && (
        <FormDialog open wide withReason={false} title={t('related.title')} testid={`${testid}-dialog`} onClose={() => setOpen(false)} onSubmit={() => setOpen(false)} submitLabel={t('common.close')}>
          <EntityRelatedBody kind={kind} id={id} />
        </FormDialog>
      )}
    </>
  );
}
