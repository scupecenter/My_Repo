import { X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { usePostCountAdjustment } from '@/api/stockCount';
import type { StockLevel } from '@/api/types';
import { useStock } from '@/api/warehouse';
import { ScanButton } from '@/components/ScanButton';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';

interface CountLine { item_id: string; item_code: string; item_name: string; uom: string; system: number; counted: string }

/**
 * WH-1 (migration 1461, contract 0.15.1461): count the warehouse stock. The sheet shows the system quantity of each added item (the same on-hand the
 * Stock tab shows) and takes the counted quantity; the lines that differ post one ordinary adjustment movement (counted minus system) with a reason,
 * through the existing approval chain. Lines with no difference are dropped.
 */
export function StockCountSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [lines, setLines] = useState<CountLine[]>([]);
  const [reason, setReason] = useState('');
  const found = useStock(q);
  const post = usePostCountAdjustment();
  const add = (s: StockLevel) => {
    if (lines.some((l) => l.item_id === s.item_id)) return;
    setLines([...lines, { item_id: s.item_id, item_code: s.item_code, item_name: s.item_name, uom: s.uom, system: s.on_hand ?? 0, counted: String(s.on_hand ?? 0) }]);
  };
  const setCounted = (id: string, v: string) => setLines(lines.map((l) => (l.item_id === id ? { ...l, counted: v } : l)));
  const remove = (id: string) => setLines(lines.filter((l) => l.item_id !== id));
  const variance = (l: CountLine) => (l.counted.trim() === '' || isNaN(Number(l.counted)) ? null : Number(l.counted) - l.system);
  const changed = lines.filter((l) => { const v = variance(l); return v !== null && v !== 0; });
  const badInput = lines.some((l) => variance(l) === null || Number(l.counted) < 0);
  const canSubmit = changed.length > 0 && !badInput && reason.trim().length >= 3 && !post.isPending;
  const done = post.data;
  return (
    <div role="dialog" aria-modal="true" aria-label={t('count.title')} data-testid="wh-count-sheet" className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
      <div className="card max-h-[90vh] w-full max-w-2xl space-y-3 overflow-y-auto p-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">{t('count.title')}</h3>
          <Tip text={t('common.close')}><button type="button" className="btn" aria-label={t('common.close')} data-testid="wh-count-close" onClick={onClose}><X size={16} aria-hidden /></button></Tip>
        </div>
        {done ? (
          <div className="space-y-2" data-testid="wh-count-done">
            <p className="text-sm">{t('count.posted_as', { doc: done.doc_no ?? done.id })}</p>
            <p className="text-sm text-mute">{t('count.done_note')}</p>
            <button type="button" className="btn btn-accent" data-testid="wh-count-done-close" onClick={onClose}>{t('common.close')}</button>
          </div>
        ) : (
          <>
            <p className="text-sm text-mute">{t('count.note')}</p>
            <div className="flex items-center gap-2">
              <input className="input flex-1" data-testid="wh-count-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('count.search')} aria-label={t('count.search')} />
              <ScanButton testId="wh-count-scan" onScan={setQ} />
            </div>
            {q.trim() !== '' && (
              <ul className="space-y-1" data-testid="wh-count-results">
                {(found.data?.items ?? []).filter((s) => !lines.some((l) => l.item_id === s.item_id)).slice(0, 8).map((s) => (
                  <li key={s.item_id} className="flex items-center justify-between gap-2 text-sm" data-testid={`wh-count-found-${s.item_code}`}>
                    <span><span className="mono">{s.item_code}</span> {s.item_name}</span>
                    <button type="button" className="btn" data-testid={`wh-count-add-${s.item_code}`} onClick={() => add(s)}>{t('count.add')}</button>
                  </li>
                ))}
              </ul>
            )}
            {lines.length === 0 ? <p className="text-sm text-mute" data-testid="wh-count-empty">{t('count.empty_lines')}</p> : (
              <table className="w-full text-sm" data-testid="wh-count-lines">
                <thead><tr className="text-start text-mute"><th className="text-start">{t('count.item')}</th><th className="text-end">{t('count.system')}</th><th className="text-end">{t('count.counted')}</th><th className="text-end">{t('count.variance')}</th><th /></tr></thead>
                <tbody>
                  {lines.map((l) => {
                    const v = variance(l);
                    return (
                      <tr key={l.item_id} data-testid={`wh-count-line-${l.item_code}`}>
                        <td><span className="mono">{l.item_code}</span> {l.item_name}{l.uom ? <span className="text-mute"> ({l.uom})</span> : null}</td>
                        <td className="text-end mono" data-testid={`wh-count-system-${l.item_code}`}>{l.system}</td>
                        <td className="text-end"><input className="input w-24 text-end" inputMode="decimal" aria-label={t('count.counted')} data-testid={`wh-count-input-${l.item_code}`} value={l.counted} onChange={(e) => setCounted(l.item_id, e.target.value)} /></td>
                        <td className="text-end mono" data-testid={`wh-count-var-${l.item_code}`}>{v === null ? '—' : v > 0 ? `+${v}` : v}</td>
                        <td className="text-end"><Tip text={t('common.remove')}><button type="button" className="btn" aria-label={t('common.remove')} data-testid={`wh-count-remove-${l.item_code}`} onClick={() => remove(l.item_id)}><X size={14} aria-hidden /></button></Tip></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <label className="block text-sm">{t('count.reason')}
              <input className="input mt-1 w-full" data-testid="wh-count-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('count.reason_hint')} />
            </label>
            {post.isError && <p role="alert" className="text-sm text-lateInk" data-testid="wh-count-error">{post.error instanceof ApiError ? errText(post.error, t) : String(post.error)}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn" data-testid="wh-count-cancel" onClick={onClose}>{t('common.cancel')}</button>
              <button type="button" className="btn btn-accent" data-testid="wh-count-submit" disabled={!canSubmit}
                onClick={() => post.mutate({ reason: reason.trim(), remark: `${t('count.title')} ${new Date().toISOString().slice(0, 10)}`, lines: changed.map((l) => ({ item_id: l.item_id, qty: variance(l)! })) }, { onSuccess: () => toast(t('count.toast')) })}>
                {t('count.submit', { count: changed.length })}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
