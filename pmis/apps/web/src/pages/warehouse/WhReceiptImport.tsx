import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type WhImportRow, useWhImport } from '@/api/whImport';
import { errText } from '@/components/FormDialog';
import { parseCsv } from './csv';

const TEXT = ['doc_no', 'shipment_no', 'invoice_no', 'bol_awb_no', 'parent_shipment_no', 'pack_no', 'pallet_no', 'pallet_type'] as const;
const DATE = ['doc_date', 'ship_date'] as const;

/** Warehouse > Receive from file (P4): the bulk retro import of receipts. Check first (nothing is created), then import. Missing data does not stop a row. */
export function WhReceiptImport() {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const run = useWhImport();
  const build = (): WhImportRow[] | null => {
    const raw = parseCsv(text);
    if (raw.length === 0 || !('item_code' in raw[0]!) || !('qty' in raw[0]!)) { setErr(t('whImport.bad_header')); return null; }
    const out: WhImportRow[] = [];
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i]!;
      const qty = Number(r.qty);
      if (!(qty > 0)) { setErr(t('whImport.bad_row', { n: i + 2 })); return null; }
      const row: Record<string, unknown> = { item_code: r.item_code, qty };
      for (const k of TEXT) if (r[k]) row[k] = r[k];
      for (const k of DATE) if (r[k]) row[k] = r[k];
      if (r.serials) row.serials = r.serials.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
      out.push(row as WhImportRow);
    }
    return out;
  };
  const go = (dry: boolean) => { setErr(null); const rows = build(); if (rows) run.mutate({ dry_run: dry, rows }); };
  const onFile = (f: File | undefined) => { if (f) void f.text().then((x) => { setText(x); run.reset(); }); };
  const res = run.data;
  return (
    <section className="card space-y-3 p-4" data-testid="wh-import">
      <div><h2 className="font-bold">{t('whImport.title')}</h2><p className="text-sm text-mute">{t('whImport.note')}</p></div>
      <label className="block text-sm font-semibold">{t('whImport.file')}
        <input type="file" accept=".csv,text/csv,text/plain" className="input mt-1 font-normal" data-testid="wh-import-file" onChange={(e) => onFile(e.target.files?.[0])} /></label>
      <label className="block text-sm font-semibold">{t('whImport.text')}
        <textarea className="input mt-1 min-h-40 font-mono font-normal" dir="ltr" data-testid="wh-import-text" value={text} onChange={(e) => { setText(e.target.value); run.reset(); }} /></label>
      <div className="flex gap-2">
        <button className="btn" type="button" data-testid="wh-import-check" disabled={text.trim() === '' || run.isPending} onClick={() => go(true)}>{t('whImport.check')}</button>
        <button className="btn btn-accent" type="button" data-testid="wh-import-go" disabled={text.trim() === '' || run.isPending} onClick={() => go(false)}>{t('whImport.import')}</button>
      </div>
      {err && <p role="alert" className="text-sm text-bad" data-testid="wh-import-error">{err}</p>}
      {run.isError && <p role="alert" className="text-sm text-bad">{errText(run.error, t)}</p>}
      {res && (
        <div className="space-y-2" data-testid="wh-import-result">
          <p className="text-sm">{res.dry_run ? `${t('whImport.dry')} ${t('whImport.ok', { n: res.ok })}` : t('whImport.created', { n: res.created })}{res.failed > 0 ? ` ${t('whImport.failed', { n: res.failed })}` : ''}</p>
          {res.groups.some((g) => g.errors.length > 0) && (
            <ul className="list-disc ps-5 text-sm" data-testid="wh-import-problems">
              {res.groups.filter((g) => g.errors.length > 0).map((g) => g.errors.map((e, i) => <li key={`${g.key}-${i}`}>{g.doc_no ?? g.key}{e.row ? ` (${e.row})` : ''}: {e.message}</li>))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
