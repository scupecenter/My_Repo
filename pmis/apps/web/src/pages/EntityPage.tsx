import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useCreateManualLink, useDeleteManualLink, useEntityPage, type EntityPageLinkGroup } from '@/api/entityPage';
import { errText } from '@/components/FormDialog';
import type { EntityRelatedGroup } from '@/api/entityRelated';
import { QueryFallback } from '@/components/States';

const closed = new Set(['approved', 'closed', 'done', 'completed', 'voided', 'cancelled']);

const MANUAL_KINDS = ['register_record', 'site', 'company', 'task', 'snag', 'document', 'warehouse_item', 'issue', 'user'] as const;

function Items({ items, onDeleteManual }: {
  items: { id: string; title: string; state: string | null; href: string | null; source?: string; manual_link_id?: string | null; can_delete?: boolean }[];
  onDeleteManual?: (linkId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="ms-3 space-y-1">
      {items.map((i) => (
        <li key={i.id} className="flex flex-wrap items-center gap-x-3">
          {i.href ? <Link className="mono underline" to={i.href}>{i.title}</Link> : <span className="mono">{i.title}</span>}
          {i.state && <span className="text-mute">{t(`regState.${i.state}`, { defaultValue: i.state })}</span>}
          {i.source === 'manual' && <span className="chip bg-card2 text-mute" data-testid="entity-page-manual-badge">{t('entityPage.manual')}</span>}
          {i.can_delete && i.manual_link_id && onDeleteManual && (
            <button type="button" className="btn" data-testid={`entity-page-manual-delete-${i.manual_link_id}`}
              onClick={() => onDeleteManual(i.manual_link_id!)}>{t('entityPage.manual_delete')}</button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** 9919: add a hand-made link from this record to another (kind + id + reason); the server checks both ends. */
function ManualLinkForm({ kind, id }: { kind: string; id: string }) {
  const { t } = useTranslation();
  const create = useCreateManualLink(kind, id);
  const [toKind, setToKind] = useState<string>('register_record');
  const [toId, setToId] = useState('');
  const [reason, setReason] = useState('');
  const bad = !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(toId.trim()) || reason.trim().length < 3;
  return (
    <form className="card space-y-2 p-4" data-testid="entity-page-manual-form"
      onSubmit={(e) => { e.preventDefault(); if (!bad) create.mutate({ to_kind: toKind, to_id: toId.trim(), reason: reason.trim() }, { onSuccess: () => { setToId(''); setReason(''); } }); }}>
      <h2 className="font-semibold">{t('entityPage.manual_add')}</h2>
      <div className="flex flex-wrap gap-2">
        <label className="text-sm font-semibold">{t('entityPage.manual_kind')}
          <select className="input mt-1 font-normal" data-testid="entity-page-manual-kind" value={toKind} onChange={(e) => setToKind(e.target.value)}>
            {MANUAL_KINDS.map((k) => <option key={k} value={k}>{t(`entityPage.kind.${k}`, { defaultValue: k })}</option>)}
          </select></label>
        <label className="text-sm font-semibold">{t('entityPage.manual_id')}
          <input className="input mt-1 font-normal mono" data-testid="entity-page-manual-id" value={toId} onChange={(e) => setToId(e.target.value)} placeholder="00000000-0000-4000-8000-000000000000" /></label>
        <label className="text-sm font-semibold">{t('entityPage.manual_reason')}
          <input className="input mt-1 font-normal" data-testid="entity-page-manual-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></label>
      </div>
      {create.isError && <p role="alert" className="text-lateInk" data-testid="entity-page-manual-error">{errText(create.error, t)}</p>}
      <button type="submit" className="btn btn-accent" data-testid="entity-page-manual-submit" disabled={bad || create.isPending}>{t('entityPage.manual_add')}</button>
    </form>
  );
}
const open = (items: { state: string | null }[]) => items.filter((i) => !i.state || !closed.has(i.state)).length;

/** LH-9: the page of any kind of record in the entity catalogue (/entities/:kind/:id). Everything it shows comes from one server read that applies the rules of the link store and of the related panel. */
export function EntityPage() {
  const { t, i18n } = useTranslation();
  const { kind = '', id = '' } = useParams();
  const q = useEntityPage(kind, id);
  const delManual = useDeleteManualLink(kind, id);
  const [deleteReason, setDeleteReason] = useState('');
  const onDeleteManual = (linkId: string) => {
    const reason = deleteReason.trim().length >= 3 ? deleteReason.trim() : t('entityPage.manual_delete_reason');
    delManual.mutate({ linkId, reason });
  };
  if (!q.data) return <section className="card p-4" data-testid="entity-page"><QueryFallback queries={[q]} testid="entity-page-loading" /></section>;
  const p = q.data;
  const kindName = (i18n.language === 'ar' && p.kind_name_ar) || p.kind_name_en;
  const linkTitle = (g: EntityPageLinkGroup) => `${t(`entityPage.kind.${g.kind}`, { defaultValue: g.register_key ?? g.kind })}`;
  const relTitle = (g: EntityRelatedGroup) => (g.group === 'register' ? t(`related.register.${g.register_key}`, { defaultValue: g.register_key ?? '' }) : t(`related.group.${g.group}`));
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
              <div className="text-mute">{linkTitle(g)} ({g.count}, {t('entityPage.open_count', { count: open(g.items) })})</div>
              <Items onDeleteManual={onDeleteManual} items={g.items.map((i) => ({ id: `${i.link_type}-${i.direction}-${i.id}`, title: i.label, state: i.state, href: i.href, source: i.source, manual_link_id: i.manual_link_id, can_delete: i.can_delete }))} />
            </li>
          ))}
        </ul>
        {p.hidden > 0 && <p className="text-xs text-mute" data-testid="entity-page-hidden">{t('entityPage.hidden', { count: p.hidden })}</p>}
        {delManual.isError && <p role="alert" className="text-lateInk" data-testid="entity-page-manual-delete-error">{errText(delManual.error, t)}</p>}
      </section>
      {p.manual_links?.enabled !== false && (
        <>
          <label className="block text-sm font-semibold">{t('entityPage.manual_delete_reason_label')}
            <input className="input mt-1 font-normal" data-testid="entity-page-manual-delete-reason" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} maxLength={1000} /></label>
          <ManualLinkForm kind={kind} id={id} />
        </>
      )}
      {p.related.length > 0 && (
        <section aria-labelledby="ep-related" className="space-y-2 text-sm" data-testid="entity-page-related">
          <h2 id="ep-related" className="font-semibold">{t('related.title')}</h2>
          <ul className="space-y-2">
            {p.related.map((g) => (
              <li key={`${g.group}-${g.register_key ?? ''}`}>
                <div className="text-mute">{relTitle(g)} ({g.truncated ? `${g.count}+` : g.count}, {t('entityPage.open_count', { count: open(g.items) })})</div>
                <Items items={g.items} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
