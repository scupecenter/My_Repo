import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FormDialog } from '@/components/FormDialog';
import { useEntityFeed, type EntityFeedItem } from '@/api/entityFeatures';
import { fmtDateTime } from '@/lib/time';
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


const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const person = (v: unknown): string => str((v as { display_name?: unknown } | null | undefined)?.display_name);

/** FR-6 step 2: the Activity tab of the related panel. One list of what happened to the record (workflow steps, comments, links, lock changes), read from the one
 *  feed on the server, so each line is something the caller may already read. Shown only for a kind that has the feed and only when it has lines. */
export function EntityActivity({ kind, id }: { kind: string; id: string }) {
  const { t, i18n } = useTranslation();
  // the feed exists for tasks and register records; of the kinds of this panel only the task has it, so the others make no call
  const q = useEntityFeed(kind === 'task' ? kind : '', id);
  const items = q.data?.items ?? [];
  if (q.isError || items.length === 0) return null;
  const line = (i: EntityFeedItem): { who: string; text: string } => {
    if (i.kind === 'comment') return { who: person(i.author), text: str(i.body) };
    if (i.kind === 'link') return { who: '', text: t('activity.link_added', { kind: str(i.other_kind), defaultValue: 'Linked to {{kind}}' }) };
    if (i.kind === 'lock') return { who: str(i.by), text: [t(`activity.lock_${str(i.action)}`, { defaultValue: str(i.action) }), str(i.reason)].filter(Boolean).join(': ') };
    return { who: person(i.acted_by), text: t(`step.${str(i.action)}`, { defaultValue: str(i.action) }) };
  };
  return (
    <section aria-label={t('activity.title')} data-testid={`entity-activity-${kind}`} className="my-3 space-y-2 text-sm">
      <h3 className="font-semibold">{t('activity.title')}</h3>
      <ul className="space-y-1">
        {[...items].reverse().map((i) => {
          const l = line(i);
          return (
            <li key={`${i.kind}-${i.id}`} data-testid={`entity-activity-item-${i.kind}`}>
              <div className="text-xs text-mute">{l.who && <b className="text-ink">{l.who} · </b>}{t(`activity.kind_${i.kind}`)} · {fmtDateTime(i.at, i18n.language)}</div>
              <div>{l.text}</div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function EntityRelated({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const q = useEntityRelated(kind, id);
  const groups = q.data ?? [];
  if (q.isError || groups.length === 0) return <EntityActivity kind={kind} id={id} />;
  return (
    <>
      <section aria-label={t('related.title')} data-testid={`entity-related-${kind}`} className="my-3 space-y-2 text-sm">
        <h3 className="font-semibold">{t('related.title')}</h3>
        <Groups groups={groups} />
      </section>
      <EntityActivity kind={kind} id={id} />
    </>
  );
}

function EntityRelatedBody({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const q = useEntityRelated(kind, id);
  if (q.isLoading) return <p className="text-mute">{t('common.loading')}</p>;
  if (q.isError) return <p className="text-mute" data-testid="entity-related-error">{t('related.error')}</p>;
  if (!q.data?.length) return <><p className="text-mute" data-testid="entity-related-empty">{t('related.empty')}</p><EntityActivity kind={kind} id={id} /></>;
  return <div className="text-sm" data-testid={`entity-related-${kind}`}><Groups groups={q.data} /><EntityActivity kind={kind} id={id} /></div>;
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
