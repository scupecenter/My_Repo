import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInspectWhLine, useWhInspection, useWhInspections } from '@/api/whInspection';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';

/** Warehouse > Inspection (a): the lines of posted receipts, accept or reject a quantity. A rejected quantity goes to the quarantine with its serials. */
export function WhInspectionQueue() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('pending');
  const q = useWhInspections(status);
  const cfg = useWhInspection();
  const save = useInspectWhLine();
  const [open, setOpen] = useState<string | null>(null);
  const [acc, setAcc] = useState(''); const [rej, setRej] = useState(''); const [why, setWhy] = useState(''); const [note, setNote] = useState(''); const [sers, setSers] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="whiq-loading" />;
  const go = (lineId: string) => save.mutate({ lineId, accepted: Number(acc) || 0, rejected: Number(rej) || 0, reason: why || null, note: note || null, ...(sers.trim() ? { serials: sers.split(/[\n;,]/).map((x) => x.trim()).filter(Boolean) } : {}) },
    { onSuccess: () => { setOpen(null); setAcc(''); setRej(''); setWhy(''); setNote(''); setSers(''); } });
  return (
    <section className="card space-y-3 p-4" data-testid="wh-inspection">
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-bold">{t('whInspection.queue')}</h2>
        <select className="input ms-auto w-auto" aria-label={t('whInspection.status')} data-testid="whiq-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          {['pending', 'partial', 'done', ''].map((x) => <option key={x} value={x}>{x ? t(`whInspection.st_${x}`) : t('whInspection.st_all')}</option>)}</select></div>
      {!q.data.enabled && <p className="text-sm text-mute" data-testid="whiq-off">{t('whInspection.off')}</p>}
      {q.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="whiq-empty">{t('whInspection.none')}</p> : (
        <ul className="space-y-2">{q.data.items.map((r) => (
          <li key={r.line_id} className="rounded border border-line p-2 text-sm" data-testid={`whiq-${r.line_id}`}>
            <div className="flex flex-wrap items-center gap-2"><span className="mono font-bold" dir="ltr">{r.doc_no ?? '—'}</span><span dir="ltr">{r.item_code}</span>
              <span>{t('whInspection.qty_line', { q: r.qty, a: r.accepted, r: r.rejected })}</span><span className="chip">{t(`whInspection.st_${r.status}`)}</span>
              {r.status !== 'done' && <button type="button" className="btn ms-auto" onClick={() => { setOpen(open === r.line_id ? null : r.line_id); setAcc(String(r.qty - r.accepted - r.rejected)); }}>{t('whInspection.inspect')}</button>}</div>
            {open === r.line_id && (
              <div className="mt-2 grid gap-2 sm:grid-cols-4">
                <input className="input" type="number" min={0} step="any" aria-label={t('whInspection.accepted')} placeholder={t('whInspection.accepted')} value={acc} onChange={(e) => setAcc(e.target.value)} />
                <input className="input" type="number" min={0} step="any" aria-label={t('whInspection.rejected')} placeholder={t('whInspection.rejected')} value={rej} onChange={(e) => setRej(e.target.value)} />
                <select className="input" aria-label={t('whInspection.reason')} value={why} onChange={(e) => setWhy(e.target.value)}><option value="">{t('whInspection.reason')}</option>
                  {(cfg.data?.reject_reasons ?? []).map((x) => <option key={x} value={x}>{x}</option>)}</select>
                <input className="input" aria-label={t('whInspection.note_l')} placeholder={t('whInspection.note_l')} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
                <textarea className="input sm:col-span-4" dir="ltr" aria-label={t('whInspection.serials')} placeholder={t('whInspection.serials')} data-testid="whiq-serials" value={sers} onChange={(e) => setSers(e.target.value)} />
                <button type="button" className="btn btn-accent sm:col-span-4" data-testid="whiq-save" disabled={save.isPending} onClick={() => go(r.line_id)}>{t('whInspection.save')}</button>
                {save.isError && <p role="alert" className="text-sm text-bad sm:col-span-4">{errText(save.error, t)}</p>}
              </div>)}
          </li>))}</ul>)}
    </section>
  );
}
