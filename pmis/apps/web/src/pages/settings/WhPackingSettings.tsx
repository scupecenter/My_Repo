import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWhPacking, useWhPacking, useWhShipments } from '@/api/whPacking';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; retro_serials: boolean; pallet_types: string[] };

/**
 * Settings > Columns > Warehouse (P2 + P3): packs and pallets of receipt lines (on by default, all optional), the suggested pallet types, retro serials, and
 * the shipments with their parts and rolled-up totals. Nothing here refuses data.
 */
export function WhPackingSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWhPacking(), set = useSetWhPacking(), ship = useWhShipments();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [add, setAdd] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="whp-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, retro_serials: cur.retro_serials, pallet_types: cur.pallet_types };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const addType = () => {
    const n = add.trim();
    if (n === '' || v.pallet_types.some((x) => x.toLowerCase() === n.toLowerCase())) return;
    patch({ pallet_types: [...v.pallet_types, n] }); setAdd('');
  };
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-wh-packing">
      <div><h2 className="font-bold">{t('whPacking.title')}</h2><p className="text-sm text-mute">{t('whPacking.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="whp-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('whPacking.enabled')}</span><span className="block text-xs text-mute">{t('whPacking.enabled_note')}</span></span></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="whp-retro" checked={v.retro_serials} disabled={ro} onChange={(e) => patch({ retro_serials: e.target.checked })} />
        <span><span className="font-semibold">{t('whPacking.retro')}</span><span className="block text-xs text-mute">{t('whPacking.retro_note')}</span></span></label>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('whPacking.types')}</h3>
        <ul className="flex flex-wrap gap-2" data-testid="whp-types">
          {v.pallet_types.map((x) => (
            <li key={x} className="chip">{x}{!ro && <button type="button" className="ms-1" aria-label={t('whPacking.remove')} onClick={() => patch({ pallet_types: v.pallet_types.filter((y) => y !== x) })}>×</button>}</li>
          ))}
        </ul>
        {!ro && (
          <div className="flex gap-2">
            <input className="input" data-testid="whp-type-in" aria-label={t('whPacking.type_ph')} placeholder={t('whPacking.type_ph')} maxLength={40} value={add} onChange={(e) => setAdd(e.target.value)} />
            <button type="button" className="btn" data-testid="whp-type-add" onClick={addType}>{t('whPacking.add_type')}</button>
          </div>
        )}
      </div>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="whp-readonly">{t('whPacking.readonly')}</p>
        : <button className="btn btn-accent" data-testid="whp-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="whp-dialog" title={t('whPacking.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('whPacking.confirm')}</p>
        </FormDialog>
      )}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('whPacking.shipments')}</h3>
        {!ship.data ? <QueryFallback queries={[ship]} testid="whp-ship-loading" /> : ship.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="whp-ship-empty">{t('whPacking.none')}</p> : (
          <div className="overflow-x-auto"><table className="w-full text-start text-sm" data-testid="whp-ship">
            <thead><tr><th className="p-2">{t('whPacking.doc')}</th><th className="p-2">{t('whPacking.shipment_no')}</th><th className="p-2">{t('whPacking.invoice_no')}</th><th className="p-2">{t('whPacking.parts')}</th>
              <th className="p-2">{t('whPacking.lines')}</th><th className="p-2">{t('whPacking.qty')}</th><th className="p-2">{t('whPacking.pallets')}</th><th className="p-2">{t('whPacking.packs')}</th><th className="p-2">{t('whPacking.no_packing')}</th></tr></thead>
            <tbody>{ship.data.items.map((s) => (
              <tr key={s.entity_id} className="border-t border-line">
                <td className="p-2">{s.doc_no ?? '—'}{s.is_retro ? ` (${t('whPacking.retro_mark')})` : ''}</td><td className="p-2">{s.shipment_no ?? '—'}</td><td className="p-2">{s.invoice_no ?? '—'}</td>
                <td className="p-2">{s.parts.length}</td><td className="p-2">{s.total.lines}</td><td className="p-2">{s.total.qty}</td><td className="p-2">{s.total.pallets}</td><td className="p-2">{s.total.packs}</td><td className="p-2">{s.total.lines_no_packing}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
    </section>
  );
}
