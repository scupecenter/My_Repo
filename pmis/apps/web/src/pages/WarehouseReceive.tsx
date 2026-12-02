import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { findWhPallet, receiveWhPallet, scanWhPallet, useWhSscc, useWhWorklist, type WhPalletFound, type WhPalletReceiveResult } from '@/api/whSscc';
import { PalletLabelsDialog } from '@/components/PalletLabels';
import { ScanButton } from '@/components/ScanButton';
import { LoadingSkeleton } from '@/components/States';

type Kind = 'pallet' | 'carton' | 'serial';
const msg = (e: unknown, fb: string) => (e instanceof ApiError ? e.message : fb);

/**
 * Scan to receive (mobile first): scan the SSCC on the pallet label, then its cartons and serials, then close the pallet as received or with a discrepancy.
 * Stock is not posted here: the receipt keeps its normal approval. A person without a scanner types the code. Off by default (Settings > Warehouse).
 */
export function WarehouseReceive() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { code = '' } = useParams();
  const cfg = useWhSscc();
  const on = !!cfg.data?.enabled && !!cfg.data?.scan_receive;
  const list = useWhWorklist(on && code === '');
  const [manual, setManual] = useState('');
  const [found, setP] = useState<WhPalletFound | null>(null);
  const p = code === '' ? null : found;
  const [err, setErr] = useState<string | null>(null);
  const [last, setLast] = useState<{ result: string; value: string } | null>(null);
  const [kind, setKind] = useState<Kind>('serial');
  const [val, setVal] = useState('');
  const [note, setNote] = useState('');
  const [closed, setClosed] = useState<WhPalletReceiveResult | null>(null);
  const [labels, setLabels] = useState(false);

  useEffect(() => {
    if (!on || code === '') return;
    let live = true;
    findWhPallet(code).then((r) => { if (live) { setP(r); setErr(null); setClosed(null); setLast(null); } }).catch((e) => { if (live) { setP(null); setErr(e instanceof ApiError && e.status === 404 ? t('whr.not_found', { code }) : msg(e, t('whr.error'))); } });
    return () => { live = false; };
  }, [code, on, t]);

  const open = (c: string) => { const x = c.trim(); if (x) nav(`/warehouse/pallet/${encodeURIComponent(x)}`); };
  const lookup = (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); open(manual); setManual(''); }}>
      {cfg.data?.manual_entry !== false && <input className="input min-w-0 flex-1" dir="ltr" data-testid="whr-manual" aria-label={t('whr.manual')} placeholder={t('whr.manual')} value={manual} onChange={(e) => setManual(e.target.value)} />}
      {cfg.data?.manual_entry !== false && <button className="btn" type="submit" data-testid="whr-go">{t('whr.open')}</button>}
      <ScanButton testId="whr-scan" onScan={open} />
    </form>
  );

  if (cfg.isLoading) return <div className="p-4" data-testid="page-warehouse-receive"><LoadingSkeleton /></div>;
  if (!on) return (
    <div data-testid="page-warehouse-receive" className="card mx-auto mt-6 max-w-xl space-y-2 p-5" role="status">
      <h1 className="text-lg font-bold">{t('whr.title')}</h1><p className="text-sm text-lateInk" data-testid="whr-off">{t('whr.off')}</p>
    </div>
  );

  const doScan = async (k: Kind, v: string) => {
    if (!p || !v.trim()) return;
    try {
      const r = await scanWhPallet(p.id, k, v.trim());
      setP({ ...r.pallet, expected: r.expected, found_by: p.found_by } as WhPalletFound);
      setLast({ result: r.result, value: v.trim() }); setErr(null);
    } catch (e) { setErr(msg(e, t('whr.error'))); }
  };
  const close = async (acceptGaps: boolean) => {
    if (!p) return;
    try {
      const r = await receiveWhPallet(p.id, { note: note.trim() || null, accept_gaps: acceptGaps });
      setClosed(r); setP({ ...(r.pallet as WhPalletFound), expected: p.expected, found_by: p.found_by }); setErr(null);
      void qc.invalidateQueries({ queryKey: ['wh-receive-worklist'] });
    } catch (e) { setErr(msg(e, t('whr.error'))); }
  };

  const exp = p?.expected;
  const okSet = (k: 'carton' | 'serial') => new Set((exp?.scanned ?? []).filter((s) => s.kind === k && s.result === 'ok').map((s) => String(s.value).toLowerCase()));
  const doneC = okSet('carton'), doneS = okSet('serial');
  const isOpen = p?.status === 'expected';

  return (
    <div data-testid="page-warehouse-receive" className="mx-auto max-w-2xl space-y-3 p-2 sm:p-4">
      <h1 className="text-xl font-bold">{t('whr.title')}</h1>
      {lookup}
      {err && <p role="alert" className="card p-3 text-sm text-lateInk" data-testid="whr-error">{err}</p>}
      {!p && code === '' && (
        <section className="card space-y-2 p-3" data-testid="whr-worklist">
          <h2 className="font-semibold">{t('whr.worklist')}</h2>
          {!list.data ? <LoadingSkeleton /> : list.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="whr-worklist-empty">{t('whr.worklist_empty')}</p> : (
            <ul className="space-y-1">{list.data.items.map((r) => (
              <li key={r.movement_id} className="flex flex-wrap items-center gap-2 border-t border-line py-1 text-sm" data-testid={`whr-wl-${r.movement_id}`}>
                <b className="mono" dir="ltr">{r.doc_no ?? '—'}</b>{r.shipment_no && <span className="mono text-mute" dir="ltr">{r.shipment_no}</span>}
                <span className="ms-auto chip">{t('whr.progress', { done: (r.progress?.received ?? 0) + (r.progress?.discrepancy ?? 0), total: r.progress?.pallets ?? 0 })}</span>
              </li>))}</ul>)}
          <p className="text-xs text-mute">{t('whr.hint')}</p>
        </section>
      )}
      {p && (
        <section className="card space-y-3 p-3" data-testid="whr-pallet">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mono text-lg font-bold" dir="ltr" data-testid="whr-pallet-no">{p.pallet_no}</h2>
            <span className={`chip ${p.status === 'received' ? 'bg-okBg text-okInk' : p.status === 'discrepancy' ? 'bg-waitBg text-waitInk' : ''}`} data-testid="whr-status">{t(`whr.st_${p.status}`)}</span>
            <button type="button" className="btn ms-auto" data-testid="whr-labels" onClick={() => setLabels(true)}>{t('whr.labels')}</button>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            {p.sscc_human && <><dt className="text-mute">SSCC</dt><dd className="mono" dir="ltr">{p.sscc_human}</dd></>}
            {p.doc_no && <><dt className="text-mute">{t('whs3.receipt')}</dt><dd className="mono" dir="ltr">{p.doc_no}</dd></>}
            {p.shipment_no && <><dt className="text-mute">{t('whs3.shipment')}</dt><dd className="mono" dir="ltr">{p.shipment_no}</dd></>}
            {p.bol_awb_no && <><dt className="text-mute">BOL / AWB</dt><dd className="mono" dir="ltr">{p.bol_awb_no}</dd></>}
          </dl>
          {(p.items ?? []).length > 0 && <ul className="text-sm" data-testid="whr-items">{p.items!.map((i) => <li key={i.item_code}><b className="mono" dir="ltr">{i.item_code}</b> <bdi>{i.name_en}</bdi> · {i.qty}</li>)}</ul>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div data-testid="whr-cartons"><h3 className="text-sm font-semibold">{t('whr.cartons', { done: (exp?.cartons ?? []).filter((c) => doneC.has(c.toLowerCase())).length, total: (exp?.cartons ?? []).length })}</h3>
              <ul className="text-sm">{(exp?.cartons ?? []).map((c) => <li key={c} className="mono" dir="ltr" data-testid={`whr-c-${c}`}>{doneC.has(c.toLowerCase()) ? '✓' : '○'} {c}</li>)}</ul></div>
            <div data-testid="whr-serials"><h3 className="text-sm font-semibold">{t('whr.serials', { done: (exp?.serials ?? []).filter((c) => doneS.has(c.toLowerCase())).length, total: (exp?.serials ?? []).length })}</h3>
              <ul className="max-h-48 overflow-auto text-sm">{(exp?.serials ?? []).map((c) => <li key={c} className="mono" dir="ltr" data-testid={`whr-s-${c}`}>{doneS.has(c.toLowerCase()) ? '✓' : '○'} {c}</li>)}</ul></div>
          </div>
          {isOpen && (
            <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void doScan(kind, val); setVal(''); }}>
              <select className="input" aria-label={t('whr.kind')} data-testid="whr-kind" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                {(['serial', 'carton', 'pallet'] as const).filter((k) => k === 'pallet' || (k === 'serial' ? cfg.data?.scan_serials !== false : cfg.data?.scan_cartons !== false)).map((k) => <option key={k} value={k}>{t(`whr.k_${k}`)}</option>)}</select>
              {cfg.data?.manual_entry !== false && <input className="input min-w-0 flex-1" dir="ltr" data-testid="whr-val" aria-label={t('whr.value')} placeholder={t('whr.value')} value={val} onChange={(e) => setVal(e.target.value)} />}
              {cfg.data?.manual_entry !== false && <button className="btn btn-accent" type="submit" data-testid="whr-add">{t('whr.add')}</button>}
              <ScanButton testId="whr-item-scan" onScan={(v) => { void doScan(kind, v); }} />
            </form>
          )}
          {last && <p role="status" className={`text-sm ${last.result === 'ok' ? '' : 'text-lateInk'}`} data-testid="whr-last">{t(`whr.r_${last.result}`, { value: last.value })}</p>}
          {isOpen && (
            <div className="space-y-2">
              <input className="input w-full" data-testid="whr-note" aria-label={t('whr.note')} placeholder={t('whr.note')} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-primary" data-testid="whr-close" onClick={() => void close(false)}>{t('whr.close')}</button>
                {cfg.data?.block_receive_with_gaps && <button type="button" className="btn" data-testid="whr-close-gaps" onClick={() => void close(true)}>{t('whr.close_gaps')}</button>}
              </div>
            </div>
          )}
          {closed && (
            <div role="status" className="rounded border border-line p-2 text-sm" data-testid="whr-closed">
              <p>{t(`whr.closed_${closed.pallet.status === 'received' ? 'ok' : 'gap'}`)}</p>
              {(closed.missing_serials.length > 0 || closed.missing_cartons.length > 0 || closed.unexpected > 0) && (
                <p data-testid="whr-gaps">{t('whr.gaps', { s: closed.missing_serials.length, c: closed.missing_cartons.length, u: closed.unexpected })}</p>)}
              <p className="text-xs text-mute">{t('whr.no_stock')} ({t('whr.progress', { done: closed.receipt.received + closed.receipt.discrepancy, total: closed.receipt.pallets })})</p>
              {p.entity_id && <Link className="underline" to={`/registers/warehouse/records/${p.entity_id}`}>{t('whr.open_receipt')}</Link>}
            </div>
          )}
          <PalletLabelsDialog movementId={p.movement_id} open={labels} onClose={() => setLabels(false)} />
        </section>
      )}
    </div>
  );
}
