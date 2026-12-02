import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveWhAsn, useWhAsnVariance, fetchWhAsn } from '@/api/whAsn';
import { lookupWhItem } from '@/api/whImport';
import { errText } from '@/components/FormDialog';

/** Warehouse > Receive: the expected lines of a shipment (ASN), typed or pasted as "item code, quantity" per line, and the variance against what was received. */
export function WhAsnPanel() {
  const { t } = useTranslation();
  const [ship, setShip] = useState('');
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const save = useSaveWhAsn();
  const [asked, setAsked] = useState('');
  const vr = useWhAsnVariance(asked);
  const load = async () => {
    setErr(null); setAsked(ship.trim());
    const a = await fetchWhAsn(ship.trim());
    setText(a.items.map((i) => `${i.variant_code ?? i.item_code}, ${i.qty}`).join('\n'));
  };
  const submit = async () => {
    setErr(null);
    const lines: { item_id: string; qty: number; variant_code?: string }[] = [];
    for (const [i, raw] of text.split(/\r?\n/).filter((x) => x.trim() !== '').entries()) {
      const [code, q] = raw.split(/[,;\t]/).map((x) => x.trim());
      const qty = Number(q);
      if (!code || !(qty > 0)) { setErr(t('whAsn.bad_line', { n: i + 1 })); return; }
      try { const it = await lookupWhItem(code); lines.push({ item_id: it.item_id, qty, ...(it.via === 'variant' ? { variant_code: it.variant_code ?? code } : {}) }); } catch { setErr(t('whAsn.unknown_item', { n: i + 1 })); return; }
    }
    save.mutate({ shipmentNo: ship.trim(), lines, reason: reason.trim() }, { onSuccess: () => setAsked(ship.trim()) });
  };
  return (
    <section className="card space-y-3 p-4" data-testid="wh-asn">
      <div><h2 className="font-bold">{t('whAsn.title')}</h2><p className="text-sm text-mute">{t('whAsn.note')}</p></div>
      <div className="flex flex-wrap gap-2">
        <input className="input" dir="ltr" maxLength={60} aria-label={t('whAsn.shipment_no')} placeholder={t('whAsn.shipment_no')} data-testid="wh-asn-ship" value={ship} onChange={(e) => setShip(e.target.value)} />
        <button type="button" className="btn" data-testid="wh-asn-load" disabled={ship.trim() === ''} onClick={() => void load()}>{t('whAsn.load')}</button>
      </div>
      <textarea className="input min-h-28 w-full font-mono" dir="ltr" aria-label={t('whAsn.lines')} placeholder={t('whAsn.lines_ph')} data-testid="wh-asn-text" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <input className="input" maxLength={1000} aria-label={t('whAsn.reason')} placeholder={t('whAsn.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
        <button type="button" className="btn btn-accent" data-testid="wh-asn-save" disabled={ship.trim() === '' || reason.trim().length < 3 || save.isPending} onClick={() => void submit()}>{t('whAsn.save')}</button>
      </div>
      {err && <p role="alert" className="text-sm text-bad" data-testid="wh-asn-error">{err}</p>}
      {save.isError && <p role="alert" className="text-sm text-bad">{errText(save.error, t)}</p>}
      {vr.data && vr.data.items.length > 0 && (
        <div className="overflow-x-auto" data-testid="wh-asn-variance"><table className="w-full text-start text-sm">
          <thead><tr><th className="p-2">{t('whAsn.item')}</th><th className="p-2">{t('whAsn.expected')}</th><th className="p-2">{t('whAsn.received')}</th><th className="p-2">{t('whAsn.diff')}</th><th className="p-2">{t('whAsn.status')}</th></tr></thead>
          <tbody>{vr.data.items.map((r) => (<tr key={r.item_id} className="border-t border-line"><td className="p-2" dir="ltr">{r.item_code}</td><td className="p-2">{r.expected}</td><td className="p-2">{r.received}</td><td className="p-2">{r.diff}</td><td className="p-2">{t(`whAsn.st_${r.status}`)}</td></tr>))}</tbody>
        </table></div>)}
    </section>
  );
}
