import { Check, ScanSearch } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { StockLevel, StockMovement } from '@/api/types';
import { useAdjustment, useStock, useWhSerials } from '@/api/warehouse';
import { errText, FormDialog } from '@/components/FormDialog';
import { ScanButton } from '@/components/ScanButton';
import { QueryFallback } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { useToast } from '@/components/Toast';

/** N-128 (migration 2450, contract 0.15.2450): count the central stock by scanning, then adjust. Shown only while the Asset QR labels module is ON. */

/** A scanned text is the bare code, or a label address the code is taken from. */
export const scannedCode = (raw: string): string => {
  const m = /\/warehouse\/scan\/([^/?#]+)/.exec(raw) ?? /[?&](?:code|q)=([^&#]+)/.exec(raw);
  return decodeURIComponent(m?.[1] ?? raw).trim().slice(0, 200);
};

interface CountRow extends StockLevel { serial: boolean }

export function WarehouseCount() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [started, setStarted] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [found, setFound] = useState<Set<string>>(new Set());
  const [unexpected, setUnexpected] = useState<string[]>([]);
  const [unknown, setUnknown] = useState<string[]>([]);
  const [manual, setManual] = useState('');
  const [finishOpen, setFinishOpen] = useState(false);
  const [done, setDone] = useState<StockMovement | null>(null);

  const stock = useStock('');
  // Every serial, any status: the set of serial-tracked items, the expected units (In Stock) and what a scanned serial is.
  const serials = useWhSerials({}, started);
  const adj = useAdjustment();

  const rows: CountRow[] = useMemo(() => {
    const serialItems = new Set((serials.data?.items ?? []).map((s) => s.item_id));
    return (stock.data?.items ?? []).filter((s) => s.site_id === null).map((s) => ({ ...s, serial: serialItems.has(s.item_id) }));
  }, [stock.data, serials.data]);
  const byCode = useMemo(() => new Map(rows.map((r) => [(r.item_code ?? '').toUpperCase(), r])), [rows]);
  const expectedSerials = useMemo(() => (serials.data?.items ?? []).filter((s) => s.status === 'In Stock'), [serials.data]);
  const serialByNo = useMemo(() => new Map((serials.data?.items ?? []).map((s) => [s.serial_no, s])), [serials.data]);

  const onCode = (raw: string) => {
    const code = scannedCode(raw);
    if (!code) return;
    const ser = serialByNo.get(code);
    if (ser) {
      if (ser.status === 'In Stock') {
        setFound((f) => {
          if (f.has(code)) { toast(t('whc.already_counted', { code }), 'ok'); return f; }
          const n = new Set(f); n.add(code); return n;
        });
      } else {
        setUnexpected((u) => (u.includes(code) ? u : [...u, code]));
        toast(t('whc.unexpected_serial', { code, status: ser.status }), 'ok');
      }
      return;
    }
    const item = byCode.get(code.toUpperCase());
    if (item) {
      if (item.serial) { toast(t('whc.scan_serials', { code: item.item_code }), 'ok'); return; }
      setCounts((c) => ({ ...c, [item.item_id]: (c[item.item_id] ?? 0) + 1 }));
      return;
    }
    setUnknown((u) => (u.includes(code) ? u : [...u, code]));
  };

  const diffs = rows.filter((r) => !r.serial && (counts[r.item_id] ?? 0) !== (r.on_hand ?? 0) && counts[r.item_id] !== undefined);
  const missingSerials = expectedSerials.filter((s) => !found.has(s.serial_no));
  const touched = Object.keys(counts).length + found.size + unexpected.length + unknown.length > 0;
  const truncated = (serials.data?.items.length ?? 0) >= 1000;

  const restart = () => { setStarted(false); setCounts({}); setFound(new Set()); setUnexpected([]); setUnknown([]); setManual(''); setDone(null); setFinishOpen(false); };

  const stdCols: StdCol<CountRow>[] = [
    { id: 'code', label: t('wh.code'), w: 220, pinned: true, text: (r) => `${r.item_code} ${r.item_name}`, cell: (r) => <><b className="mono">{r.item_code}</b> {r.item_name}{r.serial && <span className="chip ms-2 bg-waitBg font-normal text-waitInk" data-testid={`whc-serial-${r.item_code}`}>{t('wh.serial')}</span>}</> },
    { id: 'expected', label: t('whc.expected'), w: 110, text: (r) => String(r.serial ? expectedSerials.filter((s) => s.item_id === r.item_id).length : (r.on_hand ?? 0)), cell: (r) => (r.serial ? expectedSerials.filter((s) => s.item_id === r.item_id).length : (r.on_hand ?? 0).toLocaleString(i18n.language)) },
    { id: 'counted', label: t('whc.counted'), w: 140, text: (r) => String(r.serial ? expectedSerials.filter((s) => s.item_id === r.item_id && found.has(s.serial_no)).length : (counts[r.item_id] ?? 0)),
      cell: (r) => r.serial
        ? <span data-testid={`whc-counted-${r.item_code}`}>{expectedSerials.filter((s) => s.item_id === r.item_id && found.has(s.serial_no)).length}</span>
        : <input className="input w-24 py-1" type="number" min={0} step="any" aria-label={`${t('whc.counted')} ${r.item_code}`} data-testid={`whc-count-${r.item_code}`}
            value={counts[r.item_id] ?? ''} placeholder="0" onChange={(e) => setCounts((c) => ({ ...c, [r.item_id]: e.target.value === '' ? 0 : Number(e.target.value) }))} /> },
    { id: 'diff', label: t('whc.diff'), w: 110, multi: true, text: (r) => {
        const d = r.serial ? expectedSerials.filter((s) => s.item_id === r.item_id && found.has(s.serial_no)).length - expectedSerials.filter((s) => s.item_id === r.item_id).length : (counts[r.item_id] ?? 0) - (r.on_hand ?? 0);
        return String(d);
      },
      cell: (r) => {
        const d = r.serial ? expectedSerials.filter((s) => s.item_id === r.item_id && found.has(s.serial_no)).length - expectedSerials.filter((s) => s.item_id === r.item_id).length : (counts[r.item_id] ?? 0) - (r.on_hand ?? 0);
        return <span data-testid={`whc-diff-${r.item_code}`} className={d !== 0 ? 'font-bold text-lateInk' : ''}>{d > 0 ? `+${d}` : d}</span>;
      } },
  ];

  if (!started) {
    return (
      <div data-testid="whc-setup" className="card max-w-xl space-y-3 p-5">
        <h2 className="text-lg font-bold">{t('whc.title')}</h2>
        <p className="text-sm text-mute">{t('whc.note')}</p>
        <QueryFallback queries={[stock]} testid="whc-loading" />
        {stock.data && <button className="btn btn-primary" data-testid="whc-start" onClick={() => setStarted(true)}><ScanSearch size={16} />{t('whc.start')}</button>}
      </div>
    );
  }

  return (
    <div data-testid="whc-count" className="space-y-3">
      {truncated && <p role="alert" className="text-sm text-lateInk" data-testid="whc-truncated">{t('whc.truncated')}</p>}
      <div className="card flex flex-wrap items-center gap-2 p-3">
        <ScanButton testId="whc-scan" stayOpen onScan={onCode} label={t('whc.scan')} />
        <input className="input w-64" dir="ltr" data-testid="whc-manual" aria-label={t('whc.manual_placeholder')} placeholder={t('whc.manual_placeholder')} value={manual}
          onChange={(e) => setManual(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { onCode(manual); setManual(''); } }} />
        <button className="btn" data-testid="whc-add" onClick={() => { onCode(manual); setManual(''); }}>{t('whc.add')}</button>
        <span className="ms-auto flex items-center gap-2">
          <button className="btn" data-testid="whc-restart" onClick={restart}>{t('whc.restart')}</button>
          <button className="btn btn-accent" data-testid="whc-finish" disabled={!touched} onClick={() => setFinishOpen(true)}>{t('whc.finish')}</button>
        </span>
      </div>
      <QueryFallback queries={[stock, serials]} testid="whc-loading" />
      {stock.data && serials.data && (
        <StandardTable<CountRow> screen="warehouse-count" exportName="warehouse-count" testid="whc-table" cols={stdCols} rows={rows} rowId={(r) => r.item_id} rowTestId={(r) => `whc-row-${r.item_code}`}
          empty={t('wh.empty')} noun="items" />
      )}
      {(unexpected.length > 0 || unknown.length > 0) && (
        <div className="card space-y-2 p-3 text-sm" data-testid="whc-flagged">
          {unexpected.length > 0 && <p role="alert" data-testid="whc-unexpected">{t('whc.unexpected_n', { count: unexpected.length })}: <span className="mono" dir="ltr">{unexpected.join(', ')}</span></p>}
          {unknown.length > 0 && <p role="alert" data-testid="whc-unknown">{t('whc.unknown_n', { count: unknown.length })}: <span className="mono" dir="ltr">{unknown.join(', ')}</span></p>}
        </div>
      )}
      {done && (
        <div className="card flex flex-wrap items-center gap-2 p-3 text-sm" data-testid="whc-done">
          <Check size={16} className="text-doneInk" />
          <span>{t('whc.created', { doc: done.doc_no ?? '' })}</span>
          {done.register_record_id && <Link className="btn" data-testid="whc-open-doc" to={`/registers/warehouse?record=${done.register_record_id}`}>{t('whc.open_doc')}</Link>}
          <button className="btn" data-testid="whc-new-round" onClick={restart}>{t('whc.new_round')}</button>
        </div>
      )}
      {finishOpen && !done && (
        <FormDialog open onClose={() => setFinishOpen(false)} testid="whc-finish-dialog" title={t('whc.review_title')} busy={adj.isPending} error={adj.isError ? errText(adj.error, t) : null}
          onSubmit={(reason) => {
            const lines = diffs.map((r) => ({ item_id: r.item_id, qty: (counts[r.item_id] ?? 0) - (r.on_hand ?? 0) }));
            if (!lines.length) { setFinishOpen(false); return; }
            adj.mutate({ record_type: 'adj', reason, remark: t('whc.remark_auto'), lines }, { onSuccess: (m) => { setDone(m); setFinishOpen(false); } });
          }}>
          <div className="space-y-2 text-sm" data-testid="whc-review">
            {diffs.length > 0
              ? <ul className="list-inside list-disc" data-testid="whc-review-lines">{diffs.map((r) => <li key={r.item_id}><b className="mono">{r.item_code}</b> {r.item_name}: {(counts[r.item_id] ?? 0) - (r.on_hand ?? 0)}</li>)}</ul>
              : <p data-testid="whc-no-diff">{t('whc.no_diff')}</p>}
            {(missingSerials.length > 0 || unexpected.length > 0) && (
              <p className="text-lateInk" data-testid="whc-review-serials">
                {t('whc.serial_note', { missing: missingSerials.length, unexpected: unexpected.length })}
                <span className="mono block" dir="ltr">{[...missingSerials.map((s) => s.serial_no), ...unexpected].join(', ')}</span>
              </p>
            )}
          </div>
        </FormDialog>
      )}
    </div>
  );
}
