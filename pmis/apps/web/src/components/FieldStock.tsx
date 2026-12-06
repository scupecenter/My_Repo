import { Plus, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScanButton } from '@/components/ScanButton';
import { Tip } from '@/components/Tip';
import type { FieldMovementDraft } from '@/lib/fieldOutbox';

export interface StockItem { id: string; code: string; name?: string | null }
export interface StockSite { id: string; code: string }
const TYPES = ['te_dn', 'cw_dn', 'te_rn', 'cw_rn'] as const;

/** Match a scanned or typed text to an item: the code first (exact, then ignoring case), then the start of the code. */
export function matchItem(items: StockItem[], text: string): StockItem | null {
  const q = text.trim().toLowerCase();
  if (!q) return null;
  return items.find((i) => i.code.toLowerCase() === q) ?? items.find((i) => i.code.toLowerCase().startsWith(q)) ?? null;
}

/**
 * Field mode, Stock tab (ENG-6, contract 0.15.1448): a delivery or return note made on the device. The note is queued like a snag photo and sent when there is a
 * connection with the same door and rights as a note made online (POST /warehouse/movements); the document then waits for the normal approval. Items and sites come
 * from the copy kept on the device. Nothing here is a permission.
 */
export function FieldStock({ items, sites, onQueue }: { items: StockItem[]; sites: StockSite[]; onQueue: (d: FieldMovementDraft, label: string) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [type, setType] = useState<FieldMovementDraft['record_type']>('te_dn');
  const [siteId, setSiteId] = useState('');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<{ item: StockItem; qty: string }[]>([]);
  const [code, setCode] = useState('');
  const [miss, setMiss] = useState(false);
  const add = (text: string) => {
    const it = matchItem(items, text);
    if (!it) { setMiss(true); return; }
    setMiss(false); setCode('');
    setLines((ls) => (ls.some((l) => l.item.id === it.id) ? ls : [...ls, { item: it, qty: '1' }]));
  };
  const qtys = lines.map((l) => Number(l.qty));
  const ready = !!siteId && lines.length > 0 && qtys.every((n) => Number.isFinite(n) && n > 0);
  const submit = async () => {
    const site = sites.find((s) => s.id === siteId);
    const ok = await onQueue({ record_type: type, site_id: siteId, ...(reason.trim() ? { reason: reason.trim() } : {}), lines: lines.map((l, i) => ({ item_id: l.item.id, qty: qtys[i]!, item_label: l.item.code })) }, `${type.toUpperCase()} ${site?.code ?? ''}`.trim());
    if (ok) { setLines([]); setReason(''); }
  };
  return (
    <section className="card space-y-3 p-4" data-testid="field-stock">
      <h2 className="font-bold">{t('fieldStock.title')}</h2>
      <p className="text-sm text-mute">{t('fieldStock.note')}</p>
      <div className="flex flex-wrap gap-2">
        <select className="input" aria-label={t('fieldStock.type')} data-testid="field-stock-type" value={type} onChange={(e) => setType(e.target.value as FieldMovementDraft['record_type'])}>
          {TYPES.map((x) => <option key={x} value={x}>{t(`fieldStock.type_${x}`)}</option>)}
        </select>
        <select className="input" aria-label={t('fieldStock.site')} data-testid="field-stock-site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">{t('fieldStock.pick_site')}</option>
          {sites.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input" dir="ltr" placeholder={t('fieldStock.code')} aria-label={t('fieldStock.code')} data-testid="field-stock-code" value={code} onChange={(e) => { setCode(e.target.value); setMiss(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(code); } }} />
        <Tip text={t('fieldStock.add')}><button type="button" className="btn" aria-label={t('fieldStock.add')} data-testid="field-stock-add" onClick={() => add(code)}><Plus size={14} aria-hidden /></button></Tip>
        <ScanButton testId="field-stock-scan" onScan={add} />
      </div>
      {miss && <p role="alert" className="text-sm text-lateInk" data-testid="field-stock-miss">{t('fieldStock.no_item')}</p>}
      {lines.length === 0 ? <p className="text-sm text-mute">{t('fieldStock.no_lines')}</p> : (
        <ul className="space-y-1">
          {lines.map((l, i) => (
            <li key={l.item.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="field-stock-line">
              <span className="mono" dir="ltr">{l.item.code}</span><span className="text-mute"><bdi>{l.item.name ?? ''}</bdi></span>
              <input type="number" min="0" step="any" className="input ms-auto w-24" aria-label={t('fieldStock.qty')} data-testid={`field-stock-qty-${i}`} value={l.qty}
                onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
              <Tip text={t('fieldStock.remove')}><button type="button" className="btn" aria-label={t('fieldStock.remove')} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden /></button></Tip>
            </li>
          ))}
        </ul>
      )}
      <input className="input w-full" placeholder={t('fieldStock.reason')} aria-label={t('fieldStock.reason')} data-testid="field-stock-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      <button type="button" className="btn btn-accent" disabled={!ready} data-testid="field-stock-save" onClick={() => void submit()}><Send size={14} aria-hidden />{t('fieldStock.save')}</button>
    </section>
  );
}
