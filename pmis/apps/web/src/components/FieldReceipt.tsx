import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import type { WarehouseItem } from '@/api/types';
import { scanMessageKey, scanTarget, type ScanResult } from '@/lib/scanTarget';
import { ScanButton } from './ScanButton';
import type { ReceiptLine } from '@/lib/fieldReceipt';

/**
 * Field mode > Receiving: goods received against a purchase order. Type or scan the order number, then scan each item's code (or type it) against the copy
 * kept on this device and give the quantity; the receipt waits in the queue like the snag actions and is sent as one packing list (see lib/fieldSync.ts).
 */
export function FieldReceipt({ items, pending, onAct }: {
  items: WarehouseItem[];
  pending: (po: string) => number;
  onAct: (po: string, docNo: string, lines: ReceiptLine[]) => void;
}) {
  const { t } = useTranslation();
  const [po, setPo] = useState('');
  const [docNo, setDocNo] = useState('');
  const [code, setCode] = useState('');
  const [qty, setQty] = useState('');
  const [res, setRes] = useState<ScanResult<WarehouseItem> | null>(null);
  const [lines, setLines] = useState<ReceiptLine[]>([]);
  const cands = useMemo(() => items.map((r) => ({ code: r.code, aliases: r.manufacturer ? [r.manufacturer] : [], record: r })), [items]);
  const resolve = (raw: string) => { setCode(raw); setRes(raw.trim() ? scanTarget(raw, cands) : null); };
  const msg = res ? scanMessageKey(res) : null;
  const match = res?.kind === 'match' ? res.record : null;
  const nameOf = (r: WarehouseItem) => r.name_en ?? r.code;
  const add = () => {
    if (!match) return;
    const n = Number(qty);
    if (!Number.isFinite(n) || n <= 0) return;
    setLines((ls) => {
      const i = ls.findIndex((l) => l.item_id === match.id);
      const row = { item_id: match.id, code: match.code, name: nameOf(match), qty: n };
      return i >= 0 ? ls.map((l, j) => (j === i ? { ...l, qty: l.qty + n } : l)) : [...ls, row];
    });
    setCode(''); setQty(''); setRes(null);
  };
  const poKey = po.trim();
  const waiting = poKey ? pending(poKey) : 0;
  return (
    <section className="card space-y-3 p-4" data-testid="field-receipt">
      <h2 className="font-bold">{t('field.receipt_title')}</h2>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm">
          <span className="font-semibold">{t('field.receipt_po')}</span>
          <input className="input mt-1 w-44" dir="ltr" data-testid="field-rc-po" value={po} onChange={(e) => setPo(e.target.value)} />
        </label>
        <ScanButton testId="field-rc-po-scan" onScan={(raw) => setPo(raw)} />
        <label className="block text-sm">
          <span className="font-semibold">{t('field.receipt_doc')}</span>
          <input className="input mt-1 w-36" dir="ltr" data-testid="field-rc-doc" value={docNo} onChange={(e) => setDocNo(e.target.value)} />
        </label>
        {waiting > 0 && <span className="chip bg-waitBg text-waitInk">{t('field.pending', { count: waiting })}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
        <ScanButton testId="field-rc-scan" onScan={resolve} />
        <form className="flex flex-1 flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (match) add(); else resolve(code); }}>
          <input className="input w-44" dir="ltr" aria-label={t('field.receipt_code')} placeholder={t('field.receipt_code')} data-testid="field-rc-code" value={code} onChange={(e) => { setCode(e.target.value); setRes(null); }} />
          <input className="input w-24" dir="ltr" inputMode="decimal" aria-label={t('field.receipt_qty')} placeholder={t('field.receipt_qty')} data-testid="field-rc-qty" value={qty} onChange={(e) => setQty(e.target.value)} />
          <button type="submit" className="btn" data-testid="field-rc-add">{t('field.receipt_add')}</button>
        </form>
      </div>
      {msg && <p role="status" className="text-sm text-waitInk" data-testid="field-rc-msg">{t(msg)}</p>}
      {match && <p className="text-sm" data-testid="field-rc-match"><b className="mono">{match.code}</b> {nameOf(match)}</p>}
      {lines.length > 0 && (
        <ul className="space-y-1 border-t border-line pt-2" data-testid="field-rc-lines">
          {lines.map((l, i) => (
            <li key={l.item_id} className="flex items-center gap-2 text-sm" data-testid="field-rc-line">
              <b className="mono">{l.code}</b><span>{l.name}</span><span className="chip bg-card text-ink">{l.qty}</span>
              <button type="button" className="btn ms-auto" aria-label={t('field.discard')} data-testid={`field-rc-drop-${i}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn btn-accent" data-testid="field-rc-queue" disabled={!poKey || lines.length === 0}
        onClick={() => { onAct(poKey, docNo.trim(), lines); setLines([]); setDocNo(''); }}>{t('field.receipt_queue')}</button>
      {items.length === 0 && <p className="text-sm text-mute">{t('field.receipt_none')}</p>}
    </section>
  );
}
