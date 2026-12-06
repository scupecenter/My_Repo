import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveWhDiscrepancy, useWhDiscrepancies, useWhDiscrepancySettings, useWhDiscrepancySuggest } from '@/api/whDiscrepancy';
import { errText } from '@/components/FormDialog';

/** Warehouse > Receive: discrepancies of a shipment with a reason code (suggested from the ASN variance), the claim status, and the report per reason code. */
export function WhDiscrepancyPanel() {
  const { t } = useTranslation();
  const cfg = useWhDiscrepancySettings();
  const [ship, setShip] = useState('');
  const [asked, setAsked] = useState('');
  const [status, setStatus] = useState('');
  const [reason, setReason] = useState('');
  const [codes, setCodes] = useState<Record<string, string>>({});
  const sug = useWhDiscrepancySuggest(asked);
  const rep = useWhDiscrepancies(status);
  const save = useSaveWhDiscrepancy();
  const list = cfg.data?.reasons ?? [];
  const canSave = reason.trim().length >= 3 && !save.isPending;
  return (
    <section className="card space-y-3 p-4" data-testid="wh-disc">
      <div><h2 className="font-bold">{t('whDisc.title')}</h2><p className="text-sm text-mute">{t('whDisc.note')}</p></div>
      <div className="flex flex-wrap gap-2">
        <input className="input" dir="ltr" maxLength={60} aria-label={t('whDisc.shipment_no')} placeholder={t('whDisc.shipment_no')} data-testid="wh-disc-ship" value={ship} onChange={(e) => setShip(e.target.value)} />
        <button type="button" className="btn" data-testid="wh-disc-load" disabled={ship.trim() === ''} onClick={() => setAsked(ship.trim())}>{t('whDisc.suggest')}</button>
        <input className="input" maxLength={1000} aria-label={t('whDisc.reason')} placeholder={t('whDisc.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      {sug.data && sug.data.items.length === 0 && <p className="text-sm text-mute" data-testid="wh-disc-none">{t('whDisc.no_variance')}</p>}
      {sug.data && sug.data.items.length > 0 && (
        <ul className="space-y-2" data-testid="wh-disc-suggest">{sug.data.items.map((r) => (
          <li key={r.item_id} className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm">
            <span dir="ltr">{r.item_code}</span><span>{r.qty}</span>
            <select className="input w-auto" aria-label={t('whDisc.code')} value={codes[r.item_id] ?? r.reason_code} onChange={(e) => setCodes({ ...codes, [r.item_id]: e.target.value })}>
              {[...new Set([codes[r.item_id] ?? r.reason_code, ...list])].map((x) => <option key={x} value={x}>{x}</option>)}</select>
            <button type="button" className="btn ms-auto" disabled={!canSave} data-testid={`wh-disc-add-${r.item_code}`}
              onClick={() => save.mutate({ shipment_no: asked, item_id: r.item_id, reason_code: codes[r.item_id] ?? r.reason_code, qty: r.qty, reason: reason.trim() })}>{t('whDisc.record')}</button>
          </li>))}</ul>)}
      {save.isError && <p role="alert" className="text-sm text-bad">{errText(save.error, t)}</p>}
      <div className="flex items-center gap-2"><h3 className="text-sm font-semibold">{t('whDisc.report')}</h3>
        <select className="input ms-auto w-auto" aria-label={t('whDisc.claim')} data-testid="wh-disc-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          {['', 'open', 'claimed', 'resolved'].map((x) => <option key={x} value={x}>{x ? t(`whDisc.cl_${x}`) : t('whDisc.cl_all')}</option>)}</select></div>
      {rep.data && rep.data.totals.length > 0 && <ul className="flex flex-wrap gap-2" data-testid="wh-disc-totals">{rep.data.totals.map((x) => <li key={x.reason_code} className="chip">{x.reason_code}: {x.count} / {x.qty}</li>)}</ul>}
      {rep.data && rep.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="wh-disc-empty">{t('whDisc.empty')}</p> : (
        <ul className="space-y-1 text-sm">{(rep.data?.items ?? []).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2" data-testid={`wh-disc-row-${r.id}`}>
            <span className="mono" dir="ltr">{r.shipment_no}</span><span dir="ltr">{r.item_code}</span><span>{r.qty}</span><span className="chip">{r.reason_code}</span>
            <select className="input ms-auto w-auto" aria-label={t('whDisc.claim')} value={r.claim_status} disabled={!canSave}
              onChange={(e) => save.mutate({ id: r.id, shipment_no: r.shipment_no, item_id: r.item_id, reason_code: r.reason_code, qty: r.qty, note: r.note ?? null, claim_status: e.target.value as 'open' | 'claimed' | 'resolved', reason: reason.trim() })}>
              {['open', 'claimed', 'resolved'].map((x) => <option key={x} value={x}>{t(`whDisc.cl_${x}`)}</option>)}</select>
          </li>))}</ul>)}
    </section>
  );
}
