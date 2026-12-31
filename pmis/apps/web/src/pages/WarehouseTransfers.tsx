import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useCreateReservation, useCreateTransfer, useSaveWhLocation, useSetReorder,
  useTransferTransition, useWhLocations, useWhItems,
} from '@/api/warehouse';
import { errText } from '@/components/FormDialog';
import { PmoPicker } from '@/components/PmoPicker';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const s = (v: unknown) => (v == null ? '' : String(v));
type Row = Record<string, unknown>;

/**
 * DOM-23: locations (store/van/site/region, keeper), transfer form with
 * serial scan (scanner types the serial then Enter), Send/Receive with
 * in-transit levels, reservations tied to a site plan or work order, and
 * a reorder level per location. The Receive button is the field-app
 * receive path: same screen, phone width, serial scan field.
 */
export function WarehouseTransfers() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language.startsWith('ar');
  const q = useWhLocations();
  const items = useWhItems({ q: '', include_inactive: false });
  const saveLoc = useSaveWhLocation();
  const create = useCreateTransfer();
  const transition = useTransferTransition();
  const reserve = useCreateReservation();
  const reorder = useSetReorder();
  const [code, setCode] = useState(''); const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState(''); const [kind, setKind] = useState('store');
  const [keeper, setKeeper] = useState(''); const [site, setSite] = useState('');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [item, setItem] = useState(''); const [qty, setQty] = useState(10);
  const [serial, setSerial] = useState(''); const [serials, setSerials] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [planRef, setPlanRef] = useState(''); const [woRef, setWoRef] = useState('');
  const [reorderLevel, setReorderLevel] = useState(0);
  if (!q.data) return <QueryFallback queries={[q]} testid="wh-transfers-loading" />;
  const locations = (q.data.items ?? []) as Row[];
  const levels = (q.data.levels ?? []) as Row[];
  const transfers = (q.data.transfers ?? []) as Row[];
  const reservations = (q.data.reservations ?? []) as Row[];
  const locName = (l: Row) => `${s(l.code)} · ${(ar && s(l.name_ar)) || s(l.name_en)}`;
  const itemOptions = ((items.data?.items ?? []) as unknown as Row[]);

  return (
    <section className="space-y-4" data-testid="wh-transfers">
      <div className="space-y-2">
        <h2 className="font-bold">{t('wh.locations')}</h2>
        <ul className="space-y-1">
          {locations.map((l) => (
            <li key={s(l.id)} className="flex flex-wrap gap-2 text-sm" data-testid={`wh-location-${s(l.code)}`}>
              <span className="font-semibold">{locName(l)}</span>
              <span className="text-mute">{t(`wh.location_kind_${s(l.kind)}`)}{l.is_central ? ` · ${t('wh.central')}` : ''}{l.keeper_name ? ` · ${s(l.keeper_name)}` : ''}</span>
            </li>
          ))}
        </ul>
        <div className="grid gap-2 sm:grid-cols-3" data-testid="wh-location-form">
          <label className="block text-sm">{t('wh.location_code')}
            <input className="input mt-1 block w-full" data-testid="wh-location-code" value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())} /></label>
          <label className="block text-sm">{t('wh.name_en')}
            <input className="input mt-1 block w-full" data-testid="wh-location-name-en" value={nameEn}
              onChange={(e) => setNameEn(e.target.value)} /></label>
          <label className="block text-sm">{t('wh.name_ar')}
            <input className="input mt-1 block w-full" data-testid="wh-location-name-ar" value={nameAr}
              onChange={(e) => setNameAr(e.target.value)} /></label>
          <label className="block text-sm">{t('wh.location_kind')}
            <select className="input mt-1 block w-full" data-testid="wh-location-kind" value={kind}
              onChange={(e) => setKind(e.target.value)}>
              {['store', 'van', 'site', 'region'].map((k) => (
                <option key={k} value={k}>{t(`wh.location_kind_${k}`)}</option>))}
            </select></label>
          <label className="block text-sm">{t('wh.keeper')}
            <PmoPicker kind="users" value={keeper} onChange={setKeeper} testId="wh-location-keeper" /></label>
          <label className="block text-sm">{t('wh.site')}
            <PmoPicker kind="sites" value={site} onChange={setSite} testId="wh-location-site" /></label>
          <button type="button" className="btn btn-accent self-end" data-testid="wh-location-save"
            disabled={!code.trim() || !nameEn.trim() || !nameAr.trim() || saveLoc.isPending}
            onClick={() => saveLoc.mutate({
              code: code.trim(), name_en: nameEn.trim(), name_ar: nameAr.trim(), kind,
              keeper_id: keeper || null, site_id: site || null, is_active: true,
              reason: reason.trim() || 'Warehouse location',
            }, { onSuccess: () => toast(t('wh.location_saved')) })}>{t('wh.save_location')}</button>
        </div>
        {saveLoc.isError && <p role="alert" className="text-sm text-lateInk">{errText(saveLoc.error, t)}</p>}
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <h3 className="font-semibold">{t('wh.transfer_new')}</h3>
        <div className="grid gap-2 sm:grid-cols-3" data-testid="wh-transfer-form">
          <label className="block text-sm">{t('wh.from_location')}
            <select className="input mt-1 block w-full" data-testid="wh-transfer-from" value={from}
              onChange={(e) => setFrom(e.target.value)}>
              <option value="">{t('wh.choose_location')}</option>
              {locations.map((l) => <option key={s(l.id)} value={s(l.id)}>{locName(l)}</option>)}
            </select></label>
          <label className="block text-sm">{t('wh.to_location')}
            <select className="input mt-1 block w-full" data-testid="wh-transfer-to" value={to}
              onChange={(e) => setTo(e.target.value)}>
              <option value="">{t('wh.choose_location')}</option>
              {locations.map((l) => <option key={s(l.id)} value={s(l.id)}>{locName(l)}</option>)}
            </select></label>
          <label className="block text-sm">{t('wh.item')}
            <select className="input mt-1 block w-full" data-testid="wh-transfer-item" value={item}
              onChange={(e) => setItem(e.target.value)}>
              <option value="">{t('wh.choose_item')}</option>
              {itemOptions.map((i) => (
                <option key={s(i.id)} value={s(i.id)}>{s(i.code)} · {(ar && s(i.name_ar)) || s(i.name_en)}</option>))}
            </select></label>
          <label className="block text-sm">{t('wh.qty')}
            <input type="number" min={0} step="any" className="input mt-1 block w-full" data-testid="wh-transfer-qty"
              value={qty} onChange={(e) => setQty(Number(e.target.value))} /></label>
          <label className="block text-sm">{t('wh.serial_scan')}
            <input className="input mt-1 block w-full" data-testid="wh-transfer-serial" value={serial}
              onChange={(e) => setSerial(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && serial.trim()) {
                  e.preventDefault();
                  setSerials([...serials, serial.trim()]); setSerial('');
                }
              }} /></label>
          <label className="block text-sm">{t('wh.reason')}
            <input className="input mt-1 block w-full" data-testid="wh-transfer-reason" value={reason}
              onChange={(e) => setReason(e.target.value)} /></label>
        </div>
        {serials.length > 0 && (
          <p className="text-sm" data-testid="wh-transfer-serials">
            {t('wh.serials_count', { count: serials.length })}: {serials.join(', ')}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-accent" data-testid="wh-transfer-create"
            disabled={!from || !to || from === to || !item || qty <= 0 || reason.trim().length < 3 || create.isPending}
            onClick={() => create.mutate({
              from_location_id: from, to_location_id: to, reason: reason.trim(),
              lines: [{ item_id: item, qty, serials }],
            }, { onSuccess: () => { toast(t('wh.transfer_created')); setSerials([]); } })}>
            {t('wh.transfer_create')}</button>
          <button type="button" className="btn" data-testid="wh-reservation-create"
            disabled={!from || !item || qty <= 0 || (!planRef.trim() && !woRef.trim() && !site) || reserve.isPending}
            onClick={() => reserve.mutate({
              item_id: item, location_id: from, qty, site_id: site || null,
              site_plan_ref: planRef.trim() || null, work_order_ref: woRef.trim() || null,
              reason: reason.trim() || 'Stock reservation',
            }, { onSuccess: () => toast(t('wh.reservation_created')) })}>
            {t('wh.reserve')}</button>
          <label className="block text-sm">{t('wh.site_plan_ref')}
            <input className="input mt-1 block" data-testid="wh-reservation-plan" value={planRef}
              onChange={(e) => setPlanRef(e.target.value)} /></label>
          <label className="block text-sm">{t('wh.work_order_ref')}
            <input className="input mt-1 block" data-testid="wh-reservation-wo" value={woRef}
              onChange={(e) => setWoRef(e.target.value)} /></label>
          <label className="block text-sm">{t('wh.reorder_level')}
            <input type="number" min={0} step="any" className="input mt-1 block" data-testid="wh-reorder-level"
              value={reorderLevel} onChange={(e) => setReorderLevel(Number(e.target.value))} /></label>
          <button type="button" className="btn self-end" data-testid="wh-reorder-save"
            disabled={!from || !item || reorder.isPending}
            onClick={() => reorder.mutate({ location_id: from, item_id: item, reorder_level: reorderLevel },
              { onSuccess: () => toast(t('wh.reorder_saved')) })}>{t('wh.save_reorder')}</button>
        </div>
        {create.isError && <p role="alert" className="text-sm text-lateInk">{errText(create.error, t)}</p>}
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <h3 className="font-semibold">{t('wh.transfers')}</h3>
        <ul className="space-y-2">
          {transfers.map((tr) => (
            <li key={s(tr.id)} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`wh-transfer-${s(tr.doc_no)}`}>
              <span className="mono font-semibold">{s(tr.doc_no)}</span>
              <span>{s(tr.from_code)} → {s(tr.to_code)}</span>
              <span className="chip" data-testid="wh-transfer-state">{t(`wh.transfer_state_${s(tr.state)}`)}</span>
              <span className="text-mute">
                {((tr.lines ?? []) as Row[]).map((l) => `${s(l.item_code)} × ${s(l.qty)}${Array.isArray(l.serials) && l.serials.length ? ` (${(l.serials as string[]).join(', ')})` : ''}`).join(' · ')}
              </span>
              {tr.state === 'requested' && (
                <button type="button" className="btn" data-testid={`wh-transfer-send-${s(tr.doc_no)}`}
                  disabled={transition.isPending}
                  onClick={() => transition.mutate({ id: s(tr.id), to: 'sent', reason: reason.trim() || 'Send transfer' },
                    { onSuccess: () => toast(t('wh.transfer_sent')) })}>{t('wh.send')}</button>
              )}
              {tr.state === 'sent' && (
                <button type="button" className="btn btn-accent" data-testid={`wh-transfer-receive-${s(tr.doc_no)}`}
                  disabled={transition.isPending}
                  onClick={() => transition.mutate({ id: s(tr.id), to: 'received', reason: reason.trim() || 'Receive transfer' },
                    { onSuccess: () => toast(t('wh.transfer_received')) })}>{t('wh.receive')}</button>
              )}
            </li>
          ))}
        </ul>
        {transition.isError && <p role="alert" className="text-sm text-lateInk">{errText(transition.error, t)}</p>}
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <h3 className="font-semibold">{t('wh.location_levels')}</h3>
        <ul className="space-y-1">
          {levels.map((l, i) => (
            <li key={i} className="text-sm" data-testid={`wh-level-${s(l.location_code)}-${s(l.item_code)}`}>
              {s(l.location_code)} · {s(l.item_code)}: {t('wh.on_hand')} {s(l.on_hand)} · {t('wh.in_transit')} {s(l.in_transit)}
              {' · '}{t('wh.reserved')} {s(l.reserved)} · {t('wh.reorder_level')} {s(l.reorder_level)}
              {l.below_reorder === true && <span className="chip ms-2 bg-lateBg text-lateInk">{t('wh.below_reorder')}</span>}
            </li>
          ))}
        </ul>
        {reservations.length > 0 && (
          <ul className="space-y-1" data-testid="wh-reservations">
            {reservations.map((r) => (
              <li key={s(r.id)} className="text-sm">
                {t('wh.reserved')}: {s(r.item_code)} × {s(r.qty)}
                {r.site_plan_ref ? ` · ${s(r.site_plan_ref)}` : ''}{r.work_order_ref ? ` · ${s(r.work_order_ref)}` : ''}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
