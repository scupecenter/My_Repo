import { useState } from 'react';
import { Table } from '@/components/Table';
import { useTranslation } from 'react-i18next';
import {
  useArchiveSubscription, useCreateSubscription, useInboundSources, useIntegrationLinks, useIntegrationSubscriptions, useIntegrationProvenance, useRecordRefs, useValueMaps, useSaveInboundMatch, useSaveSubscriptionMask, useSaveValueMaps,
  type InboundMatch, type IntegrationSubscription, type ValueMapRow,
} from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Integration > Mapping (G5, G9, FM-15, FM-16, FM-19, FM-32): per link - the value map (value, currency and unit of measure
 * rows), the stable external references of the link's records, how an inbound source matches records, and the fields masked in
 * each outbound destination. Every save asks a reason; the value map is saved as a whole with the link's version.
 */
const KINDS = ['value', 'currency', 'uom'] as const;
const MODES = ['create', 'match', 'upsert'] as const;
// Destination masks are applied in the outbound build (migration 9780, per destination, in the link's mask mode),
// and the binding save enforces the source revision (migration 12318): both editors are live.
const emptyRow: ValueMapRow = { field_code: '', map_kind: 'value', from_value: '', to_value: '', precision: null };

function ValueMaps({ linkId }: { linkId: string }) {
  const { t } = useTranslation();
  const query = useValueMaps(linkId);
  return <div className="card space-y-2 p-4"><h2 className="font-bold">{t('integration.vm_title')}</h2>
    {query.isLoading ? <LoadingSkeleton /> : !query.data || query.isError ? <ErrorState onRetry={() => void query.refetch()} /> :
      <ValueMapsEditor key={`${linkId}-${query.data.version}`} linkId={linkId} rev={query.data.version} current={query.data.rows} />}
  </div>;
}

function ValueMapsEditor({ linkId, rev, current }: { linkId: string; rev: number; current: ValueMapRow[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveValueMaps();
  const [rows, setRows] = useState<ValueMapRow[]>(current);
  const [reason, setReason] = useState('');
  const set = (i: number, p: Partial<ValueMapRow>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const seen = new Set<string>();
  let duplicate = false;
  for (const r of rows) {
    const key = JSON.stringify([r.field_code, r.map_kind, r.from_value]);
    if (seen.has(key)) duplicate = true;
    seen.add(key);
  }
  const valid = rows.length <= 2000 && !duplicate && rows.every((r) => /^[a-z][a-z0-9_]{0,40}$/.test(r.field_code) &&
    KINDS.includes(r.map_kind) && r.from_value.length > 0 && r.from_value.length <= 200 && r.to_value.length > 0 && r.to_value.length <= 200 &&
    (r.precision === null || (Number.isInteger(r.precision) && r.precision >= 0 && r.precision <= 6)));
  return (
    <div className="space-y-2" data-testid="mapping-value-maps">
      <UnsavedGuard scope="settings" dirty={JSON.stringify(rows) !== JSON.stringify(current) || !!reason.trim()} needsReason label={t('integration.title')} onSave={async (why) => {
        if (!valid || JSON.stringify(rows) === JSON.stringify(current)) return false;
        await save.mutateAsync({ id: linkId, rev, rows, reason: why }); setReason(''); toast(t('integration.done')); return true;
      }} />
      <p className="text-sm text-mute">{t('integration.vm_hint')}</p>
      {rows.length > 0 && (
        <div className="overflow-x-auto"><Table caption={t('integration.title')} className="table min-w-max">
          <thead><tr><th>{t('integration.col_field')}</th><th>{t('integration.col_kind')}</th><th>{t('integration.vm_from')}</th><th>{t('integration.vm_to')}</th><th title={t('integration.vm_precision_hint')}>{t('integration.vm_precision')}</th><th></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} data-testid={`vm-row-${i}`}>
                <td><input className="input w-32 font-mono" data-testid={`vm-field-${i}`} value={r.field_code} onChange={(e) => set(i, { field_code: e.target.value })} aria-label={t('integration.col_field')} /></td>
                <td><select className="input min-w-32" data-testid={`vm-kind-${i}`} value={r.map_kind} onChange={(e) => set(i, { map_kind: e.target.value as ValueMapRow['map_kind'] })} aria-label={t('integration.col_kind')}>
                  {KINDS.map((k) => <option key={k} value={k}>{t(`integration.vm_kind_${k}`)}</option>)}</select></td>
                <td><input className="input w-32" data-testid={`vm-from-${i}`} value={r.from_value} onChange={(e) => set(i, { from_value: e.target.value })} aria-label={t('integration.vm_from')} /></td>
                <td><input className="input w-32" data-testid={`vm-to-${i}`} value={r.to_value} onChange={(e) => set(i, { to_value: e.target.value })} aria-label={t('integration.vm_to')} /></td>
                <td><input type="number" min={0} max={6} className="input w-20" data-testid={`vm-precision-${i}`} value={r.precision ?? ''} onChange={(e) => set(i, { precision: e.target.value === '' ? null : Number(e.target.value) })} aria-label={t('integration.vm_precision')} /></td>
                <td><button type="button" className="btn px-2 py-1 text-xs" data-testid={`vm-remove-${i}`} onClick={() => setRows(rows.filter((_, k) => k !== i))}>{t('integration.vm_remove')}</button></td>
              </tr>
            ))}
          </tbody>
        </Table></div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" data-testid="vm-add" disabled={rows.length >= 2000} onClick={() => setRows([...rows, { ...emptyRow }])}>{t('integration.vm_add')}</button>
        <input className="input min-w-0 flex-1" data-testid="vm-reason" maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
        <button type="button" className="btn btn-accent" data-testid="vm-save" disabled={reason.trim().length < 3 || !valid || save.isPending || JSON.stringify(rows) === JSON.stringify(current)}
          onClick={() => save.mutate({ id: linkId, rev, rows, reason: reason.trim() }, { onSuccess: () => { setReason(''); toast(t('integration.done')); }, onError: (e) => toast(e.message) })}>{t('common.save')}</button>
      </div>
      {duplicate && <p className="text-xs text-badInk" role="alert">{t('integration.vm_duplicate')}</p>}
      <p className="text-xs text-mute">{t('integration.vm_replace_note')}</p>
    </div>
  );
}

function RecordRefs({ linkId, registers }: { linkId: string; registers: string[] }) {
  const { t } = useTranslation();
  const [selected, setRegister] = useState('');
  const register = selected || registers[0] || '';
  const [ref, setRef] = useState('');
  const [record, setRecord] = useState('');
  const q = useRecordRefs(register ? linkId : '', register);
  const rows = q.data?.items.filter((r) => !ref.trim() || r.external_ref.includes(ref.trim())) ?? [];
  return (
    <div className="card space-y-2 p-4" data-testid="mapping-refs">
      <h2 className="font-bold">{t('integration.refs_title')}</h2>
      <p className="text-sm text-mute">{t('integration.refs_hint')}</p>
      <select className="input" data-testid="refs-register" value={register} onChange={(e) => setRegister(e.target.value)} aria-label={t('integration.filter_register')}>
        {registers.map((r) => <option key={r} value={r}>{t(`register.${r}`, r)}</option>)}
      </select>
      <input className="input w-full" value={ref} onChange={(e) => setRef(e.target.value)} aria-label={t('integration.refs_external')} placeholder={t('integration.refs_external')} />
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : !rows.length ? (
        <EmptyState title={t('integration.refs_empty')} hint={t('integration.refs_empty_body')} />
      ) : (
        <Table caption={t('integration.title')} className="w-full border-separate border-spacing-x-3 border-spacing-y-2 text-start text-sm [&_td]:align-top [&_th]:text-start" data-testid="refs-table">
          <thead><tr><th>{t('integration.col_register')}</th><th>{t('integration.col_record')}</th><th>{t('integration.refs_external')}</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={`${r.register_key}-${r.record_id}`} data-testid={`ref-${r.record_id}`}>
              <td>{t(`register.${r.register_key}`, r.register_key)}</td><td><button type="button" className="text-link font-mono text-xs" title={r.record_id} aria-expanded={record === r.record_id} onClick={() => setRecord(record === r.record_id ? '' : r.record_id)}>{r.record_id.slice(0, 8)}</button></td><td className="font-mono text-xs">{r.external_ref}</td>
            </tr>
          ))}</tbody>
        </Table>
      )}
      {record && rows.some((r) => r.record_id === record) && <RecordProvenance recordId={record} />}
    </div>
  );
}

function RecordProvenance({ recordId }: { recordId: string }) {
  const { t } = useTranslation();
  const q = useIntegrationProvenance(recordId);
  return <section className="border-t border-line pt-2" data-testid="mapping-record-provenance">
    <h3 className="font-bold">{t('integration.provenance_title')}</h3>
    {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : !q.data?.fields.length ?
      <p className="text-sm text-mute">{t('integration.provenance_empty')}</p> :
      <dl className="space-y-2">{q.data.fields.map((row) => <div key={row.field_code} className="text-sm">
        <dt className="font-mono">{row.field_code}</dt>
        <dd className="text-mute"><bdi>{row.source}</bdi> · <bdi>{row.at}</bdi>{row.request_id && <> · <bdi>{row.request_id}</bdi></>}</dd>
      </div>)}</dl>}
  </section>;
}

function InboundMatchForm({ linkId }: { linkId: string }) {
  const { t } = useTranslation();
  const q = useInboundSources();
  const [id, setId] = useState('');
  const list = q.data?.sources.filter((s) => !s.archived) ?? [];
  const source = list.find((s) => s.id === id);
  const ready = !!source && Number.isInteger(source.rev) && source.link_id !== undefined && source.match_mode !== undefined && source.match_key !== undefined && typeof source.ops_enabled === 'boolean';
  return <div className="card space-y-2 p-4" data-testid="mapping-inbound">
    <h2 className="font-bold">{t('integration.inbound_title')}</h2>
    <p className="text-sm text-mute">{t('integration.inbound_hint')}</p>
    {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : <>
      <select className="input" data-testid="inbound-source" value={id} aria-label={t('integration.inbound_source')} onChange={(e) => setId(e.target.value)}>
        <option value="">{t('integration.inbound_source')}</option>
        {list.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select>
      {source && (ready ? <InboundEditor key={`${source.id}-${source.rev}`} sourceId={source.id} version={source.rev} linkId={linkId}
        current={{ link_id: source.link_id!, match_mode: source.match_mode!, match_key: source.match_key!, ops_enabled: source.ops_enabled! }} /> :
        <p className="text-sm text-mute">{t('integration.inbound_hint')}</p>)}
    </>}
  </div>;
}

function InboundEditor({ linkId, sourceId, version, current }: { linkId: string; sourceId: string; version: number; current: InboundMatch }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveInboundMatch();
  const [v, setV] = useState<InboundMatch>(current);
  const [rebind, setRebind] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <div className="space-y-2">
      <UnsavedGuard scope="settings" dirty={JSON.stringify(v) !== JSON.stringify(current) || rebind || !!reason.trim()} needsReason label={t('integration.title')} onSave={async (why) => {
        if ((current.link_id !== linkId && !rebind) || (v.match_mode !== 'create' && !v.match_key?.trim())) return false;
        await save.mutateAsync({ source_id: sourceId, version, value: { ...v, link_id: linkId, match_key: v.match_key?.trim() || null }, reason: why }); setReason(''); toast(t('integration.done')); return true;
      }} />
      {current.link_id !== linkId && <label className="text-sm"><input type="checkbox" checked={rebind} onChange={(e) => setRebind(e.target.checked)} /> {t('integration.bind_selected_link')}</label>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex items-center justify-between gap-2 text-sm" title={t('integration.inbound_mode_hint')}><span>{t('integration.inbound_mode')}</span>
          <select className="input w-40" data-testid="inbound-mode" value={v.match_mode} onChange={(e) => setV({ ...v, match_mode: e.target.value as InboundMatch['match_mode'] })}>
            {MODES.map((m) => <option key={m} value={m}>{t(`integration.inbound_mode_${m}`)}</option>)}</select></label>
        <label className="flex items-center justify-between gap-2 text-sm" title={t('integration.inbound_key_hint')}><span>{t('integration.inbound_key')}</span>
          <input className="input w-40 max-w-full" data-testid="inbound-key" value={v.match_key ?? ''} onChange={(e) => setV({ ...v, match_key: e.target.value || null })} /></label>
        <label className="flex items-center justify-between gap-2 text-sm" title={t('integration.inbound_ops_hint')}><span>{t('integration.inbound_ops')}</span>
          <input type="checkbox" className="h-4 w-4" data-testid="inbound-ops" checked={v.ops_enabled} onChange={(e) => setV({ ...v, ops_enabled: e.target.checked })} /></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input min-w-0 flex-1" data-testid="inbound-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
        <button type="button" className="btn btn-accent" data-testid="inbound-save" disabled={(current.link_id !== linkId && !rebind) || reason.trim().length < 3 || (v.match_mode !== 'create' && !v.match_key?.trim()) || save.isPending}
          onClick={() => save.mutate({ source_id: sourceId, version, value: { ...v, link_id: linkId, match_key: v.match_key?.trim() || null }, reason: reason.trim() }, { onSuccess: () => { setReason(''); toast(t('integration.done')); }, onError: (e) => toast(e.message) })}>{t('common.save')}</button>
      </div>
    </div>
  );
}

function MaskRow({ sub }: { sub: IntegrationSubscription }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveSubscriptionMask();
  const archive = useArchiveSubscription();
  const [text, setText] = useState(sub.masked_fields?.join('\n') ?? '');
  const [reason, setReason] = useState('');
  const fields = text.split('\n').map((s) => s.trim()).filter(Boolean);
  const dirty = fields.join('\n') !== sub.masked_fields?.join('\n');
  const writable = sub.rev !== null && sub.masked_fields !== null;
  return (
    <div className="space-y-1 border-t border-line pt-2" data-testid={`mask-${sub.id}`}>
      <UnsavedGuard scope="settings" dirty={dirty || !!reason.trim()} needsReason label={t('integration.title')} onSave={async (why) => {
        if (!writable || !dirty || fields.length > 200 || fields.some((field) => field.length > 120)) return false;
        await save.mutateAsync({ sub, masked_fields: fields, reason: why }); setReason(''); toast(t('integration.done')); return true;
      }} />
      <div className="flex flex-wrap items-center gap-2 text-sm font-bold">{sub.label} <span className="font-mono text-xs font-normal text-mute">{sub.target}</span>
        {sub.has_secret && <span className="rounded bg-surface px-1.5 text-xs font-normal text-mute">{t('integration.sub_secret_set')}</span>}
        <button type="button" className="btn px-2 py-1 text-xs" data-testid={`mask-archive-${sub.id}`} disabled={reason.trim().length < 3 || archive.isPending}
          onClick={() => archive.mutate({ id: sub.id, reason: reason.trim() }, { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) })}>{t('integration.archive')}</button></div>
      <textarea className="input h-20 w-full font-mono text-xs" data-testid={`mask-fields-${sub.id}`} value={text} disabled={!writable} onChange={(e) => setText(e.target.value)} aria-label={t('integration.mask_fields')} />
      <div className="flex flex-wrap items-center gap-2">
        <input className="input min-w-0 flex-1" data-testid={`mask-reason-${sub.id}`} value={reason} disabled={!writable} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
        <button type="button" className="btn btn-accent" data-testid={`mask-save-${sub.id}`} disabled={!writable || !dirty || reason.trim().length < 3 || fields.length > 200 || fields.some((field) => field.length > 120) || save.isPending}
          onClick={() => save.mutate({ sub, masked_fields: fields, reason: reason.trim() }, { onSuccess: () => { setReason(''); toast(t('integration.done')); }, onError: (e) => toast(e.message) })}>{t('common.save')}</button>
      </div>
    </div>
  );
}

function NewSubscription({ linkId }: { linkId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const create = useCreateSubscription();
  const [form, setForm] = useState({ label: '', target: '', secret: '', events: 'register_record_changed', reason: '' });
  const events = form.events.split(',').map((s) => s.trim()).filter(Boolean);
  const valid = !!form.label.trim() && /^https:\/\/[^/\s]/.test(form.target.trim()) && events.length > 0 && form.reason.trim().length >= 3;
  return (
    <div className="space-y-2 border-t border-line pt-2" data-testid="sub-create">
      <UnsavedGuard scope="settings" dirty={!!form.label.trim() || !!form.target.trim() || !!form.secret || form.events !== 'register_record_changed' || !!form.reason.trim()} needsReason label={t('integration.title')} onSave={async (why) => {
        if (!form.label.trim() || !/^https:\/\/[^/\s]/.test(form.target.trim()) || !events.length) return false;
        await create.mutateAsync({ link_id: linkId, label: form.label.trim(), target: form.target.trim(), secret: form.secret || undefined, events, reason: why });
        setForm({ label: '', target: '', secret: '', events: 'register_record_changed', reason: '' }); toast(t('integration.done')); return true;
      }} />
      <h3 className="text-sm font-bold">{t('integration.sub_new')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm"><span className="text-mute">{t('integration.col_label')}</span>
          <input className="input mt-1 w-full" data-testid="sub-label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></label>
        <label className="text-sm"><span className="text-mute">{t('integration.sub_target')}</span>
          <input className="input mt-1 w-full font-mono text-xs" data-testid="sub-target" placeholder="https://erp.example.com/events" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} /></label>
        <label className="text-sm"><span className="text-mute">{t('integration.sub_secret')}</span>
          <input type="password" autoComplete="new-password" className="input mt-1 w-full" data-testid="sub-secret" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} /></label>
        <label className="text-sm"><span className="text-mute">{t('integration.sub_events')}</span>
          <input className="input mt-1 w-full font-mono text-xs" data-testid="sub-events" value={form.events} onChange={(e) => setForm({ ...form, events: e.target.value })} /></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input min-w-0 flex-1" data-testid="sub-reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
        <button type="button" className="btn btn-accent" data-testid="sub-save" disabled={!valid || create.isPending}
          onClick={() => create.mutate({ link_id: linkId, label: form.label.trim(), target: form.target.trim(), secret: form.secret || undefined, events, reason: form.reason.trim() },
            { onSuccess: () => { setForm({ label: '', target: '', secret: '', events: 'register_record_changed', reason: '' }); toast(t('integration.done')); }, onError: (e) => toast(e.message) })}>{t('integration.sub_create')}</button>
      </div>
    </div>
  );
}

function Masks({ linkId, linkMask }: { linkId: string; linkMask: string[] }) {
  const { t } = useTranslation();
  const q = useIntegrationSubscriptions(linkId);
  return (
    <div className="card space-y-2 p-4" data-testid="mapping-masks">
      <h2 className="font-bold">{t('integration.mask_title')}</h2>
      <p className="text-sm text-mute">{t('integration.mask_hint')}</p>
      {linkMask.length > 0 && <p className="text-xs text-mute" data-testid="mask-link-list">{t('integration.mask_link_list', { fields: linkMask.join(', ') })}</p>}
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : !q.data?.items.length ? (
        <EmptyState title={t('integration.mask_empty')} hint={t('integration.mask_empty_body')} />
      ) : q.data.items.map((s) => <MaskRow key={`${s.id}-${s.rev}`} sub={s} />)}
      <NewSubscription linkId={linkId} />
    </div>
  );
}

export function IntegrationMapping() {
  const { t } = useTranslation();
  const links = useIntegrationLinks();
  const [id, setId] = useState('');
  const link = links.data?.items.find((l) => l.id === id);
  return (
    <section className="space-y-3 pb-12" data-testid="integration-mapping">
      <select className="input" data-testid="mapping-link" value={id} onChange={(e) => setId(e.target.value)} aria-label={t('integration.pick_link')}>
        <option value="">{t('integration.pick_link')}</option>
        {(links.data?.items ?? []).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
      </select>
      {link && (
        <div className="space-y-3" key={link.id}>
          <ValueMaps linkId={link.id} />
          <RecordRefs linkId={link.id} registers={link.registers} />
          <InboundMatchForm linkId={link.id} />
          <Masks linkId={link.id} linkMask={link.mask_list} />
        </div>
      )}
    </section>
  );
}
