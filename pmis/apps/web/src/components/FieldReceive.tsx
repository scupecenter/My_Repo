import { Plus, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScanButton } from '@/components/ScanButton';
import { Tip } from '@/components/Tip';
import type { ReceiptPayload } from '@/lib/fieldReceiving';

export interface ReceiveItem { id: string; code: string; name?: string | null }
export interface ReceiveOrder { id: string; label: string }

/** Match a scanned or typed text to an item: the code first (exact, then ignoring case), then the start of the code. */
export function matchReceiveItem(items: ReceiveItem[], text: string): ReceiveItem | null {
  const q = text.trim().toLowerCase();
  if (!q) return null;
  return items.find((i) => i.code.toLowerCase() === q) ?? items.find((i) => i.code.toLowerCase().startsWith(q)) ?? null;
}

/**
 * Field mode, Receive tab (WH-5, contract 0.15.1596): a receipt against an approved Procurement order, made on the device. It is queued like a snag photo and sent
 * when there is a connection with the same door and rights as a receipt made in the Warehouse; the document then waits for approval. Orders and items come from the
 * copy kept on the device. Nothing here is a permission.
 */
export function FieldReceive({ items, orders, onQueue }: { items: ReceiveItem[]; orders: ReceiveOrder[]; onQueue: (p: ReceiptPayload, label: string) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [orderId, setOrderId] = useState('');
  const [docNo, setDocNo] = useState('');
  const [remark, setRemark] = useState('');
  const [lines, setLines] = useState<{ item: ReceiveItem; qty: string }[]>([]);
  const [code, setCode] = useState('');
  const [miss, setMiss] = useState(false);
  const add = (text: string) => {
    const it = matchReceiveItem(items, text);
    if (!it) { setMiss(true); return; }
    setMiss(false); setCode('');
    setLines((ls) => (ls.some((l) => l.item.id === it.id) ? ls : [...ls, { item: it, qty: '1' }]));
  };
  const qtys = lines.map((l) => Number(l.qty));
  const ready = !!orderId && lines.length > 0 && qtys.every((n) => Number.isFinite(n) && n > 0);
  const submit = async () => {
    const o = orders.find((x) => x.id === orderId);
    const ok = await onQueue({ orderId, ...(docNo.trim() ? { docNo: docNo.trim() } : {}), ...(remark.trim() ? { remark: remark.trim() } : {}), lines: lines.map((l, i) => ({ item_id: l.item.id, qty: qtys[i]!, item_label: l.item.code })) }, o?.label ?? '');
    if (ok) { setLines([]); setDocNo(''); setRemark(''); }
  };
  return (
    <section className="card space-y-3 p-4" data-testid="field-receive">
      <h2 className="font-bold">{t('fieldReceive.title')}</h2>
      <p className="text-sm text-mute">{t('fieldReceive.note')}</p>
      <select className="input w-full" aria-label={t('fieldReceive.order')} data-testid="field-receive-order" value={orderId} onChange={(e) => setOrderId(e.target.value)}>
        <option value="">{t('fieldReceive.pick_order')}</option>
        {orders.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      {orders.length === 0 && <p className="text-sm text-mute" data-testid="field-receive-no-orders">{t('fieldReceive.no_orders')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input className="input" dir="ltr" placeholder={t('fieldReceive.code')} aria-label={t('fieldReceive.code')} data-testid="field-receive-code" value={code} onChange={(e) => { setCode(e.target.value); setMiss(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(code); } }} />
        <Tip text={t('fieldReceive.add')}><button type="button" className="btn" aria-label={t('fieldReceive.add')} data-testid="field-receive-add" onClick={() => add(code)}><Plus size={14} aria-hidden /></button></Tip>
        <ScanButton testId="field-receive-scan" onScan={add} />
      </div>
      {miss && <p role="alert" className="text-sm text-lateInk" data-testid="field-receive-miss">{t('fieldReceive.no_item')}</p>}
      {lines.length === 0 ? <p className="text-sm text-mute">{t('fieldReceive.no_lines')}</p> : (
        <ul className="space-y-1">
          {lines.map((l, i) => (
            <li key={l.item.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="field-receive-line">
              <span className="mono" dir="ltr">{l.item.code}</span><span className="text-mute"><bdi>{l.item.name ?? ''}</bdi></span>
              <input type="number" min="0" step="any" className="input ms-auto w-24" aria-label={t('fieldReceive.qty')} data-testid={`field-receive-qty-${i}`} value={l.qty}
                onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
              <Tip text={t('fieldReceive.remove')}><button type="button" className="btn" aria-label={t('fieldReceive.remove')} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden /></button></Tip>
            </li>
          ))}
        </ul>
      )}
      <input className="input w-full" dir="ltr" placeholder={t('fieldReceive.doc_no')} aria-label={t('fieldReceive.doc_no')} data-testid="field-receive-doc" maxLength={80} value={docNo} onChange={(e) => setDocNo(e.target.value)} />
      <input className="input w-full" placeholder={t('fieldReceive.remark')} aria-label={t('fieldReceive.remark')} data-testid="field-receive-remark" maxLength={2000} value={remark} onChange={(e) => setRemark(e.target.value)} />
      <button type="button" className="btn btn-accent" disabled={!ready} data-testid="field-receive-save" onClick={() => void submit()}><Send size={14} aria-hidden />{t('fieldReceive.save')}</button>
    </section>
  );
}
