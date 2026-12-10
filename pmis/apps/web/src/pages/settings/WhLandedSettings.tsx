import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type WhCostItem, useRecomputeWhLanded, useWhLandedFinance, useWhValuation, useSaveWhCosts, useSetWhLanded, useSetWhLandedOverride, useWhLanded, useWhLandedView } from '@/api/whLanded';
import { useWhShipments } from '@/api/whPacking';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; post_valuation: boolean; method: 'value' | 'qty' | 'weight'; kinds: string[]; currency: string };
const METHODS = ['value', 'qty', 'weight'] as const;

/**
 * Settings > Columns > Warehouse (landed cost): the switch (off by default), the allocation method, the cost kinds and the currency; below, the costs of one shipment
 * (freight, customs, ...) with the landed unit cost of each receipt line, the invoices of the same order, and a manual override per line. Stacked layout on a phone.
 */
export function WhLandedSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWhLanded(), set = useSetWhLanded();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [add, setAdd] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="whl-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, post_valuation: cur.post_valuation, method: cur.method, kinds: cur.kinds, currency: cur.currency };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const addKind = () => {
    const n = add.trim();
    if (n === '' || v.kinds.length >= 12 || v.kinds.some((x) => x.toLowerCase() === n.toLowerCase())) return;
    patch({ kinds: [...v.kinds, n] }); setAdd('');
  };
  const valid = v.kinds.length > 0 && /^[A-Z]{3}$/.test(v.currency);
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-wh-landed">
      <div><h2 className="font-bold">{t('whLanded.title')}</h2><p className="text-sm text-mute">{t('whLanded.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="whl-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('whLanded.enabled')}</span><span className="block text-xs text-mute">{t('whLanded.enabled_note')}</span></span></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="whl-post" checked={v.post_valuation} disabled={ro || !v.enabled} onChange={(e) => patch({ post_valuation: e.target.checked })} />
        <span><span className="font-semibold">{t('whLanded.post')}</span><span className="block text-xs text-mute">{t('whLanded.post_note')}</span></span></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm"><span className="font-semibold">{t('whLanded.method')}</span>
          <select className="input mt-1 w-full" data-testid="whl-method" value={v.method} disabled={ro} onChange={(e) => patch({ method: e.target.value as Draft['method'] })}>
            {METHODS.map((m) => <option key={m} value={m}>{t(`whLanded.method_${m}`)}</option>)}
          </select><span className="block text-xs text-mute">{t(`whLanded.method_${v.method}_note`)}</span></label>
        <label className="block text-sm"><span className="font-semibold">{t('whLanded.currency')}</span>
          <input className="input mt-1 w-full" data-testid="whl-currency" maxLength={3} value={v.currency} disabled={ro} onChange={(e) => patch({ currency: e.target.value.toUpperCase() })} /></label>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('whLanded.kinds')}</h3>
        <ul className="flex flex-wrap gap-2" data-testid="whl-kinds">
          {v.kinds.map((x) => (
            <li key={x} className="chip">{x}{!ro && <button type="button" className="ms-1" aria-label={t('whLanded.remove')} onClick={() => patch({ kinds: v.kinds.filter((y) => y !== x) })}>×</button>}</li>
          ))}
        </ul>
        {!ro && (
          <div className="flex gap-2">
            <input className="input min-w-0 flex-1" data-testid="whl-kind-in" aria-label={t('whLanded.kind_ph')} placeholder={t('whLanded.kind_ph')} maxLength={40} value={add} onChange={(e) => setAdd(e.target.value)} />
            <button type="button" className="btn" data-testid="whl-kind-add" onClick={addKind}>{t('whLanded.add_kind')}</button>
          </div>
        )}
      </div>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="whl-readonly">{t('whLanded.readonly')}</p>
        : <button className="btn btn-accent" data-testid="whl-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="whl-dialog" title={t('whLanded.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('whLanded.confirm')}</p>
        </FormDialog>
      )}
      {cur.enabled && <ShipmentCosts />}
      {cur.enabled && <ValuationFinance />}
    </section>
  );
}

function ShipmentCosts() {
  const { t } = useTranslation();
  const toast = useToast();
  const ship = useWhShipments();
  const [sel, setSel] = useState<string | null>(null);
  const view = useWhLandedView(sel);
  const [rows, setRows] = useState<WhCostItem[] | null>(null);
  const [ask, setAsk] = useState<'save' | 'recompute' | { line: string; value: number | null } | null>(null);
  const save = useSaveWhCosts(sel ?? ''), recompute = useRecomputeWhLanded(sel ?? ''), ovr = useSetWhLandedOverride();
  const [ovIn, setOvIn] = useState<Record<string, string>>({});
  const items = ship.data?.items ?? [];
  const d = view.data;
  const list: WhCostItem[] = rows ?? (d?.costs as WhCostItem[] | undefined) ?? [];
  const edit = (i: number, p: Partial<WhCostItem>) => setRows(list.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const done = () => { toast(t('settings.audited')); setAsk(null); setRows(null); };
  const err = (m: { isError: boolean; error: unknown }) => (m.isError ? errText(m.error as never, t) : null);
  return (
    <div className="space-y-3 border-t border-line pt-3" data-testid="whl-ship">
      <h3 className="text-sm font-semibold">{t('whLanded.shipment')}</h3>
      {!ship.data ? <QueryFallback queries={[ship]} testid="whl-ship-loading" /> : items.length === 0 ? <p className="text-sm text-mute" data-testid="whl-ship-empty">{t('whLanded.none')}</p> : (
        <select className="input w-full" data-testid="whl-ship-pick" aria-label={t('whLanded.shipment')} value={sel ?? ''} onChange={(e) => { setSel(e.target.value || null); setRows(null); }}>
          <option value="">{t('whLanded.pick')}</option>
          {items.map((s) => <option key={s.entity_id} value={s.entity_id}>{[s.doc_no, s.shipment_no, s.invoice_no].filter(Boolean).join(' · ') || s.entity_id}</option>)}
        </select>
      )}
      {sel && !d ? <QueryFallback queries={[view]} testid="whl-view-loading" /> : null}
      {d && (
        <div className="space-y-3">
          <ul className="space-y-2" data-testid="whl-costs">
            {list.map((c, i) => (
              <li key={i} className="grid gap-2 rounded border border-line p-2 sm:grid-cols-5">
                <select className="input" aria-label={t('whLanded.kind')} value={c.kind} onChange={(e) => edit(i, { kind: e.target.value })}>
                  {[...new Set([...d.kinds, c.kind])].map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
                <input className="input" type="number" min={0} step="0.01" aria-label={t('whLanded.amount')} value={c.amount} onChange={(e) => edit(i, { amount: Number(e.target.value) })} />
                <select className="input" aria-label={t('whLanded.invoice')} value={c.invoice_entity_id ?? ''} onChange={(e) => edit(i, { invoice_entity_id: e.target.value || null })}>
                  <option value="">{t('whLanded.no_invoice')}</option>
                  {d.invoice_candidates.map((n) => <option key={String(n.entity_id)} value={String(n.entity_id)}>{String(n.invoice_no ?? n.entity_id)}{n.amount != null ? ` (${String(n.amount)})` : ''}</option>)}
                </select>
                <input className="input" maxLength={300} aria-label={t('whLanded.note_f')} placeholder={t('whLanded.note_f')} value={c.note ?? ''} onChange={(e) => edit(i, { note: e.target.value })} />
                <button type="button" className="btn" onClick={() => setRows(list.filter((_, j) => j !== i))}>{t('whLanded.remove')}</button>
              </li>))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="whl-cost-add" disabled={list.length >= 30} onClick={() => setRows([...list, { kind: d.kinds[0] ?? 'other', amount: 0 }])}>{t('whLanded.add_cost')}</button>
            <button type="button" className="btn btn-accent" data-testid="whl-cost-save" disabled={rows === null} onClick={() => setAsk('save')}>{t('common.save')}</button>
            <button type="button" className="btn" data-testid="whl-recompute" onClick={() => setAsk('recompute')}>{t('whLanded.recompute')}</button>
          </div>
          <p className="text-sm" data-testid="whl-total">{t('whLanded.total')}: {d.total_costs} {d.currency} · {t(`whLanded.method_${d.method}`)}</p>
          <div className="overflow-x-auto"><table className="w-full text-start text-sm" data-testid="whl-lines">
            <thead><tr><th className="p-2">{t('whLanded.doc')}</th><th className="p-2">{t('whLanded.item')}</th><th className="p-2">{t('whLanded.qty')}</th><th className="p-2">{t('whLanded.price')}</th>
              <th className="p-2">{t('whLanded.alloc')}</th><th className="p-2">{t('whLanded.unit')}</th><th className="p-2">{t('whLanded.override')}</th></tr></thead>
            <tbody>{d.lines.map((l) => {
              const id = String(l.line_id);
              return (
                <tr key={id} className="border-t border-line">
                  <td className="p-2">{String(l.doc_no ?? '—')}</td><td className="p-2">{String(l.item_code ?? '—')}</td><td className="p-2">{String(l.qty)}</td>
                  <td className="p-2">{l.unit_price == null ? t('whLanded.no_price') : String(l.unit_price)}</td><td className="p-2">{l.landed_alloc == null ? t('whLanded.incomplete') : String(l.landed_alloc)}</td>
                  <td className="p-2 font-semibold">{l.landed_unit_cost == null ? t('whLanded.incomplete') : String(l.landed_unit_cost)}</td>
                  <td className="p-2"><div className="flex gap-1">
                    <input className="input w-24" type="number" min={0} step="0.0001" aria-label={t('whLanded.override')} value={ovIn[id] ?? (l.landed_override == null ? '' : String(l.landed_override))} onChange={(e) => setOvIn({ ...ovIn, [id]: e.target.value })} />
                    <button type="button" className="btn" onClick={() => setAsk({ line: id, value: (ovIn[id] ?? '') === '' ? null : Number(ovIn[id]) })}>{t('common.save')}</button></div></td>
                </tr>);
            })}</tbody>
          </table></div>
        </div>
      )}
      {ask === 'save' && <FormDialog open onClose={() => setAsk(null)} testid="whl-save-dialog" title={t('whLanded.shipment')} busy={save.isPending} error={err(save)}
        onSubmit={(reason) => save.mutate({ items: list, reason }, { onSuccess: done })}><p className="text-sm text-mute">{t('whLanded.confirm_costs')}</p></FormDialog>}
      {ask === 'recompute' && <FormDialog open onClose={() => setAsk(null)} testid="whl-recompute-dialog" title={t('whLanded.recompute')} busy={recompute.isPending} error={err(recompute)}
        onSubmit={(reason) => recompute.mutate({ reason }, { onSuccess: done })}><p className="text-sm text-mute">{t('whLanded.confirm_recompute')}</p></FormDialog>}
      {ask !== null && typeof ask === 'object' && <FormDialog open onClose={() => setAsk(null)} testid="whl-ovr-dialog" title={t('whLanded.override')} busy={ovr.isPending} error={err(ovr)}
        onSubmit={(reason) => ovr.mutate({ lineId: ask.line, landed_unit_cost: ask.value, reason }, { onSuccess: done })}><p className="text-sm text-mute">{t('whLanded.confirm_override')}</p></FormDialog>}
    </div>
  );
}

/** Stock value (order price, or landed cost when posting is on) and the finance view of the orders that have shipment costs. */
function ValuationFinance() {
  const { t } = useTranslation();
  const val = useWhValuation(true);
  const [order, setOrder] = useState<string | null>(null);
  const fin = useWhLandedFinance(order, true);
  const f = fin.data;
  return (
    <div className="space-y-3 border-t border-line pt-3" data-testid="whl-valuation">
      <h3 className="text-sm font-semibold">{t('whLanded.valuation')}</h3>
      {!val.data ? <QueryFallback queries={[val]} testid="whl-val-loading" /> : (
        <div className="space-y-2">
          <p className="text-sm" data-testid="whl-val-total">{t('whLanded.val_total')}: {val.data.total_value} {val.data.currency} · {val.data.post_valuation ? t('whLanded.val_landed') : t('whLanded.val_price')}</p>
          <div className="overflow-x-auto"><table className="w-full text-start text-sm" data-testid="whl-val">
            <thead><tr><th className="p-2">{t('whLanded.item')}</th><th className="p-2">{t('whLanded.on_hand')}</th><th className="p-2">{t('whLanded.price')}</th><th className="p-2">{t('whLanded.unit')}</th><th className="p-2">{t('whLanded.value')}</th></tr></thead>
            <tbody>{val.data.items.map((i) => (
              <tr key={i.item_id} className="border-t border-line"><td className="p-2">{i.item_code}</td><td className="p-2">{i.on_hand}</td><td className="p-2">{i.base_unit_cost ?? t('whLanded.no_price')}</td>
                <td className="p-2">{i.landed_unit_cost ?? '—'}</td><td className="p-2 font-semibold">{i.value ?? t('whLanded.incomplete')}</td></tr>))}</tbody>
          </table></div>
        </div>
      )}
      <h3 className="text-sm font-semibold">{t('whLanded.finance')}</h3>
      {!f ? <QueryFallback queries={[fin]} testid="whl-fin-loading" /> : order === null ? (
        (f.orders ?? []).length === 0 ? <p className="text-sm text-mute" data-testid="whl-fin-empty">{t('whLanded.fin_none')}</p> : (
          <ul className="space-y-1" data-testid="whl-fin-orders">{(f.orders ?? []).map((o) => (
            <li key={o.order_id}><button type="button" className="btn w-full text-start" onClick={() => setOrder(o.order_id)}>{o.order_id.slice(0, 8)} · {t('whLanded.total')} {o.costs_total} · {t('whLanded.invoiced')} {o.invoiced}</button></li>))}</ul>)
      ) : (
        <div className="space-y-2" data-testid="whl-fin-order">
          <button type="button" className="btn" onClick={() => setOrder(null)}>{t('whLanded.back')}</button>
          <p className="text-sm">{t('whLanded.total')}: {f.costs_total} {f.currency} · {t('whLanded.linked')}: {f.costs_linked_to_invoice} · {t('whLanded.not_linked')}: {f.costs_not_linked}</p>
          <div className="overflow-x-auto"><table className="w-full text-start text-sm"><thead><tr><th className="p-2">{t('whLanded.item')}</th><th className="p-2">{t('whLanded.qty')}</th><th className="p-2">{t('whLanded.price')}</th><th className="p-2">{t('whLanded.unit')}</th><th className="p-2">{t('whLanded.diff')}</th></tr></thead>
            <tbody>{(f.boq ?? []).map((b) => (<tr key={b.item_id} className="border-t border-line"><td className="p-2">{b.item_code ?? '—'}</td><td className="p-2">{b.received_qty ?? 0}/{b.contract_qty ?? '—'}</td>
              <td className="p-2">{b.unit_price ?? '—'}</td><td className="p-2">{b.landed_unit_cost ?? t('whLanded.incomplete')}</td><td className="p-2">{b.difference ?? '—'}</td></tr>))}</tbody></table></div>
          <ul className="text-sm">{(f.invoices ?? []).map((i) => (<li key={i.entity_id}>{i.invoice_no ?? i.entity_id} · {i.amount ?? '—'} · {t('whLanded.linked')} {i.linked_costs ?? 0}</li>))}</ul>
        </div>
      )}
    </div>
  );
}
