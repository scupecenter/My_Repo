import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { lookupWhItem, useCreateWhReceipt, type WhReceiptInput } from '@/api/whImport';
import { fetchWhAsn } from '@/api/whAsn';
import { useWhShipments } from '@/api/whPacking';
import { errText } from '@/components/FormDialog';

type L = { code: string; qty: string; pack_no: string; pallet_no: string; pallet_type: string; serials: string };
const blank = (): L => ({ code: '', qty: '', pack_no: '', pallet_no: '', pallet_type: '', serials: '' });

/** Warehouse > Receive: one receipt typed by hand (shipment fields, lines with packs, pallets and serials). Everything but the item and quantity is optional; a past shipment is marked retro. */
export function WhReceiptForm() {
  const { t } = useTranslation();
  const [h, setH] = useState({ doc_no: '', doc_date: '', shipment_no: '', invoice_no: '', bol_awb_no: '', ship_date: '', parent: '', retro: false });
  const [lines, setLines] = useState<L[]>([blank()]);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const create = useCreateWhReceipt();
  const ships = useWhShipments();
  const setL = (i: number, p: Partial<L>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const fillAsn = async () => {
    setErr(null); setDone(null); setInfo(null);
    const a = await fetchWhAsn(h.shipment_no.trim());
    if (a.items.length === 0) { setErr(t('whAsn.none_filled')); return; }
    setLines(a.items.map((i) => ({ code: i.variant_code ?? i.item_code, qty: String(i.qty), pack_no: i.pack_no ?? '', pallet_no: i.pallet_no ?? '', pallet_type: '', serials: '' })));
    setInfo(t('whAsn.filled', { n: a.items.length }));
  };
  const submit = async () => {
    setErr(null); setDone(null);
    const out: NonNullable<WhReceiptInput['lines']> = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      const qty = Number(l.qty);
      if (!(qty > 0)) { setErr(t('whReceipt.bad_qty', { n: i + 1 })); return; }
      let it;
      try { it = await lookupWhItem(l.code.trim()); } catch { setErr(t('whReceipt.unknown_item', { n: i + 1 })); return; }
      const serials = l.serials.split(/[\n;,]/).map((x) => x.trim()).filter(Boolean);
      out.push({ item_id: it.item_id, qty, ...(it.via === 'variant' ? { variant_code: it.variant_code ?? l.code.trim() } : {}), ...(serials.length ? { serials } : {}),
        ...(l.pack_no ? { pack_no: l.pack_no } : {}), ...(l.pallet_no ? { pallet_no: l.pallet_no } : {}), ...(l.pallet_type ? { pallet_type: l.pallet_type } : {}) });
    }
    const body: WhReceiptInput = { record_type: 'pl', lines: out, ...(h.retro ? { is_retro: true } : {}) };
    for (const k of ['doc_no', 'shipment_no', 'invoice_no', 'bol_awb_no'] as const) if (h[k]) body[k] = h[k];
    for (const k of ['doc_date', 'ship_date'] as const) if (h[k]) body[k] = h[k];
    if (h.parent) body.parent_receipt_id = h.parent;
    create.mutate(body, { onSuccess: (m) => { setDone(m.doc_no ?? m.id); setLines([blank()]); setH({ ...h, doc_no: '' }); } });
  };
  const F = (k: 'doc_no' | 'shipment_no' | 'invoice_no' | 'bol_awb_no', label: string) => (
    <label className="block text-sm">{label}<input className="input mt-1 w-full" dir="ltr" maxLength={80} data-testid={`wh-rc-${k}`} value={h[k]} onChange={(e) => setH({ ...h, [k]: e.target.value })} /></label>);
  const D = (k: 'doc_date' | 'ship_date', label: string) => (
    <label className="block text-sm">{label}<input type="date" className="input mt-1 w-full" data-testid={`wh-rc-${k}`} value={h[k]} onChange={(e) => setH({ ...h, [k]: e.target.value })} /></label>);
  return (
    <section className="card space-y-3 p-4" data-testid="wh-receipt-form">
      <h2 className="font-bold">{t('whReceipt.title')}</h2>
      <p className="text-sm text-mute">{t('whReceipt.note')}</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {F('doc_no', t('whReceipt.doc_no'))}{D('doc_date', t('whReceipt.doc_date'))}{F('shipment_no', t('whReceipt.shipment_no'))}{F('invoice_no', t('whReceipt.invoice_no'))}
        {F('bol_awb_no', t('whReceipt.bol_awb_no'))}{D('ship_date', t('whReceipt.ship_date'))}
        <label className="block text-sm">{t('whReceipt.parent')}
          <select className="input mt-1 w-full" data-testid="wh-rc-parent" value={h.parent} onChange={(e) => setH({ ...h, parent: e.target.value })}>
            <option value="">{t('whReceipt.no_parent')}</option>
            {(ships.data?.items ?? []).map((s) => <option key={s.entity_id} value={s.entity_id}>{s.shipment_no ?? s.doc_no ?? s.entity_id}</option>)}
          </select></label>
        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" data-testid="wh-rc-retro" checked={h.retro} onChange={(e) => setH({ ...h, retro: e.target.checked })} />{t('whReceipt.retro')}</label>
      </div>
      <div className="space-y-2">
        {lines.map((l, i) => (
          <div key={i} className="grid gap-2 rounded border border-line p-2 sm:grid-cols-3 lg:grid-cols-6" data-testid={`wh-rc-line-${i}`}>
            <input className="input" dir="ltr" placeholder={t('whReceipt.item_code')} aria-label={t('whReceipt.item_code')} data-testid={`wh-rc-code-${i}`} value={l.code} onChange={(e) => setL(i, { code: e.target.value })} />
            <input className="input" type="number" min={0} step="any" placeholder={t('whReceipt.qty')} aria-label={t('whReceipt.qty')} data-testid={`wh-rc-qty-${i}`} value={l.qty} onChange={(e) => setL(i, { qty: e.target.value })} />
            <input className="input" dir="ltr" placeholder={t('whReceipt.pallet_no')} aria-label={t('whReceipt.pallet_no')} value={l.pallet_no} onChange={(e) => setL(i, { pallet_no: e.target.value })} />
            <input className="input" placeholder={t('whReceipt.pallet_type')} aria-label={t('whReceipt.pallet_type')} value={l.pallet_type} onChange={(e) => setL(i, { pallet_type: e.target.value })} />
            <input className="input" dir="ltr" placeholder={t('whReceipt.pack_no')} aria-label={t('whReceipt.pack_no')} value={l.pack_no} onChange={(e) => setL(i, { pack_no: e.target.value })} />
            <div className="flex gap-1">
              <textarea className="input min-h-9 flex-1" dir="ltr" placeholder={t('whReceipt.serials')} aria-label={t('whReceipt.serials')} value={l.serials} onChange={(e) => setL(i, { serials: e.target.value })} />
              {lines.length > 1 && <button type="button" className="btn" aria-label={t('whReceipt.remove')} onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>}
            </div>
          </div>
        ))}
        <button type="button" className="btn me-2" data-testid="wh-rc-fill-asn" disabled={h.shipment_no.trim() === ''} onClick={() => void fillAsn()}>{t('whAsn.fill')}</button>
        <button type="button" className="btn" data-testid="wh-rc-add-line" onClick={() => setLines([...lines, blank()])}>{t('whReceipt.add_line')}</button>
      </div>
      {err && <p role="alert" className="text-sm text-bad" data-testid="wh-rc-error">{err}</p>}
      {create.isError && <p role="alert" className="text-sm text-bad">{errText(create.error, t)}</p>}
      {info && <p className="text-sm" data-testid="wh-rc-info">{info}</p>}
      {done && <p className="text-sm" data-testid="wh-rc-done">{t('whReceipt.created', { doc: done })}</p>}
      <button type="button" className="btn btn-accent" data-testid="wh-rc-save" disabled={create.isPending} onClick={() => void submit()}>{t('whReceipt.save')}</button>
    </section>
  );
}
