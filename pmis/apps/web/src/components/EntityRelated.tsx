import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FormDialog } from '@/components/FormDialog';
import { fetchDeleteImpact, mergeEngineFamily, useAssetDetail, useEngineParity, useEntityGraph, useEntityImpact, useEntityRelated, type EntityKind, type EntityRelatedGroup } from '@/api/entityRelated';
import { LoadingSkeleton } from '@/components/States';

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

export function EntityRelated({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const q = useEntityRelated(kind, id);
  const groups = q.data ?? [];
  if (q.isError || groups.length === 0) return null;
  return (
    <section aria-label={t('related.title')} data-testid={`entity-related-${kind}`} className="my-3 space-y-2 text-sm">
      <h3 className="font-semibold">{t('related.title')}</h3>
      <Groups groups={groups} />
    </section>
  );
}

/** Relationship & Trigger Impact View: before editing, multi-level paths, affected link triggers and automation flows, and a value trace. */
export function EntityImpactView({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const [depth, setDepth] = useState(3);
  const [field, setField] = useState('');
  const [value, setValue] = useState('');
  const q = useEntityImpact(kind, id, depth, field.trim(), value.trim(), true);
  const d = q.data;
  return (
    <section aria-label={t('related.impact_title')} data-testid="entity-impact" className="space-y-2 text-sm">
      <h4 className="font-semibold">{t('related.impact_title')}</h4>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><span className="text-mute">{t('related.impact_depth')}</span>
          <div className="flex gap-1" data-testid="entity-impact-depth">
            {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" className={n === depth ? 'btn btn-primary' : 'btn'} aria-pressed={n === depth} onClick={() => setDepth(n)}>{n}</button>)}
          </div></div>
        <label className="space-y-1"><span className="text-mute">{t('related.impact_field')}</span>
          <input className="input" data-testid="entity-impact-field" value={field} onChange={(e) => setField(e.target.value)} /></label>
        <label className="space-y-1"><span className="text-mute">{t('related.impact_value')}</span>
          <input className="input" data-testid="entity-impact-value" value={value} onChange={(e) => setValue(e.target.value)} /></label>
      </div>
      {q.isLoading && <LoadingSkeleton rows={2} />}
      {q.isError && <p className="text-mute" data-testid="entity-impact-error">{t('related.error')}</p>}
      {d && (<>
        <p className="text-mute" data-testid="entity-impact-summary">{t('related.impact_summary', { paths: d.paths.length, triggers: d.link_triggers.length, flows: d.automation_flows.length })}{d.truncated ? ` ${t('related.impact_truncated')}` : ''}</p>
        <div data-testid="cross-control-card" className="rounded border p-2">
          <strong>{t('related.cross_control_title', { defaultValue: 'Cross-Control Change Impact' })}</strong>
          <p>{d.cross_control.summary}</p>
          {!d.cross_control.complete && (
            <p role="alert" data-testid="cross-control-incomplete">
              {t('related.cross_control_incomplete', { defaultValue: 'Incomplete card: approval must not proceed until every source is present.' })}
              {d.cross_control.missing_sources.length > 0 && <> {t('related.cross_control_missing', { defaultValue: 'Missing source(s):' })} {d.cross_control.missing_sources.join(', ')}</>}
              {d.cross_control.truncated && <> {t('related.cross_control_truncated', { defaultValue: 'Impact paths were capped, so a missing source is unproven.' })}</>}
            </p>
          )}
          {(['baseline', 'risk', 'allocation'] as const).map((source) => (
            <p key={source} data-testid={`cross-control-${source}`}>
              {t(`related.cross_control_${source}`, { defaultValue: source[0]!.toUpperCase() + source.slice(1) })}:{' '}
              {d.cross_control.sources[source].state === 'missing'
                ? t('related.cross_control_source_missing', { defaultValue: 'missing source' })
                : d.cross_control[source].map((x) => x.title).join(', ')}
            </p>
          ))}
          <p data-testid="cross-control-change">{t('related.cross_control_change', { defaultValue: 'Change' })}: {d.cross_control.change.map((x) => x.title).join(', ') || '—'}</p>
          <p>{t('related.cross_control_approval', { defaultValue: 'Approval required' })}: {d.cross_control.approval_required ? t('common.yes', { defaultValue: 'yes' }) : t('common.no', { defaultValue: 'no' })}</p>
        </div>
        <ul className="space-y-1" data-testid="entity-impact-paths">
          {d.paths.slice(0, 50).map((p, i) => (
            <li key={i} className="mono">{p.nodes.slice(1).map((n) => n.title).join(' ← ') || '—'}</li>
          ))}
        </ul>
        {d.link_triggers.length > 0 && <ul className="space-y-1" data-testid="entity-impact-triggers">
          {d.link_triggers.map((x) => <li key={x.id} className="mono">{x.register_key}.{x.source_field} → {x.target_register}.{x.target_field} ({x.enabled ? t('related.impact_enabled') : t('related.impact_disabled')})</li>)}
        </ul>}
        {d.automation_flows.length > 0 && <ul className="space-y-1" data-testid="entity-impact-flows">
          {d.automation_flows.map((x) => <li key={x.id} className="mono">{x.code}: {x.action_types.join(', ')} ({x.enabled ? t('related.impact_enabled') : t('related.impact_disabled')})</li>)}
        </ul>}
        {d.trace.length > 0 && <ol className="ms-4 list-decimal space-y-1" data-testid="entity-impact-trace">
          {d.trace.map((x) => <li key={x.step}>{x.detail}</li>)}
        </ol>}
      </>)}
    </section>
  );
}

/** REL-17: typed link graph of any catalogue kind (asset, contract, ticket, ...). */
function EntityGraphPanel({ kind, id }: { kind: EntityKind; id: string }) {
  const { t, i18n } = useTranslation();
  const q = useEntityGraph(kind, id);
  const edges = q.data?.edges ?? [];
  if (q.isError || edges.length === 0) return null;
  return (
    <section aria-label={t('related.graph_title', { defaultValue: 'Typed links' })} data-testid={`entity-graph-${kind}`} className="my-3 space-y-2 text-sm">
      <h3 className="font-semibold">{t('related.graph_title', { defaultValue: 'Typed links' })} ({edges.length})</h3>
      <ul className="space-y-1">
        {edges.map((e, i) => (
          <li key={i} className="mono">
            {e.direction === 'out' ? '→' : '←'} {(i18n.language === 'ar' ? e.name_ar : e.name_en) ?? e.link_type}
            {' '}{e.direction === 'out' ? `${e.to_kind} ${e.to_id}` : `${e.from_kind} ${e.from_id}`}
          </li>
        ))}
      </ul>
    </section>
  );
}

function EntityRelatedBody({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const q = useEntityRelated(kind, id);
  if (q.isLoading) return <LoadingSkeleton rows={3} />;
  if (q.isError) return <p className="text-mute" data-testid="entity-related-error">{t('related.error')}</p>;
  if (!q.data?.length) return <p className="text-mute" data-testid="entity-related-empty">{t('related.empty')}</p>;
  return <div className="space-y-4 text-sm" data-testid={`entity-related-${kind}`}><Groups groups={q.data} /><EntityGraphPanel kind={kind} id={id} /><EntityImpactView kind={kind} id={id} /><EntityEngineTools kind={kind} id={id} /></div>;
}

/** REL-20/25 + asset detail (999630): delete-impact preview, engine parity,
 *  one merge step and the asset detail read, all explicit admin actions. */
function EntityEngineTools({ kind, id }: { kind: EntityKind; id: string }) {
  const { t } = useTranslation();
  const parity = useEngineParity();
  const asset = useAssetDetail(kind === 'asset' ? id : null);
  const [out, setOut] = useState('');
  const [family, setFamily] = useState('');
  const [reason, setReason] = useState('');
  return (
    <section className="space-y-2" data-testid="entity-engine-tools">
      <h4 className="font-semibold">{t('related.engine_title', { defaultValue: 'Engine parity and delete impact' })}</h4>
      {parity.data && <p className="mono text-xs">{JSON.stringify(parity.data).slice(0, 400)}</p>}
      {kind === 'asset' && asset.data && <p className="mono text-xs">{JSON.stringify(asset.data).slice(0, 400)}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <button type="button" className="btn" data-testid="entity-delete-impact"
          onClick={() => void fetchDeleteImpact(kind, id).then((r) => setOut(JSON.stringify(r).slice(0, 400)))}>
          {t('related.delete_impact', { defaultValue: 'Delete impact' })}</button>
        <label className="text-sm">{t('related.merge_family', { defaultValue: 'Family' })}
          <input className="input ms-1" value={family} onChange={(e) => setFamily(e.target.value)} /></label>
        <label className="text-sm">{t('related.merge_reason', { defaultValue: 'Reason' })}
          <input className="input ms-1" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="button" className="btn" data-testid="entity-merge-step"
          disabled={!family.trim() || reason.trim().length < 3}
          onClick={() => void mergeEngineFamily(family.trim(), reason.trim()).then((r) => setOut(JSON.stringify(r).slice(0, 400)))}>
          {t('related.merge_step', { defaultValue: 'Merge step' })}</button>
      </div>
      {out && <p className="mono text-xs" data-testid="entity-engine-out">{out}</p>}
    </section>
  );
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
