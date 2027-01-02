import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { useSaveSlaE2eBounds, useSlaE2eBounds } from '@/api/scenario';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useErr } from './wf/useErr';

type Row = { min: string; max: string };

/**
 * Settings > SLA > "End-to-end CW bounds" (D40, contract 0.15.5080). The three fixed bounds E2E-B1 / B2 / B3 in working days, the same for every site.
 * Saved together with a reason and the version read (If-Match). No B-5 bound exists: the bound does not change when the site has an analysis.
 */
export function SlaE2eBounds() {
  const { t } = useTranslation();
  const toast = useToast();
  const err = useErr();
  const q = useSlaE2eBounds();
  const save = useSaveSlaE2eBounds();
  const [edits, setEdits] = useState<Record<string, Row>>({});
  const [why, setWhy] = useState('');
  const d = q.data;
  const rows: Record<string, Row> = Object.fromEntries((d?.items ?? []).map((i) => [i.sla_code, edits[i.sla_code] ?? { min: String(i.min_working_days), max: String(i.max_working_days) }]));
  if (!d) return <section className="card p-4" data-testid="sla-e2e"><QueryFallback queries={[q]} testid="sla-e2e-loading" /></section>;
  const num = (v: string) => (/^\d{1,3}$/.test(v) ? Number(v) : Number.NaN);
  const bad = d.items.some((i) => { const r = rows[i.sla_code]; return !r || Number.isNaN(num(r.min)) || Number.isNaN(num(r.max)) || num(r.min) > num(r.max); });
  const submit = () => {
    save.mutate({
      version: d.version,
      body: { reason: why.trim(), items: d.items.map((i) => ({ sla_code: i.sla_code, min_working_days: num(rows[i.sla_code].min), max_working_days: num(rows[i.sla_code].max) })) },
    }, { onSuccess: () => { setEdits({}); setWhy(''); toast(t('slaE2e.saved')); }, onError: (e) => toast(err(e)) });
  };
  const set = (code: string, k: keyof Row, v: string) => setEdits((r) => ({ ...r, [code]: { ...rows[code], [k]: v } }));
  return (
    <section className="card space-y-3 p-4" data-testid="sla-e2e">
      {/* Decision 11: edited bounds not yet saved are asked about before the user leaves (Save asks for the reason typed here) */}
      <UnsavedGuard scope="settings" dirty={Object.keys(edits).length > 0} needsReason label={t('slaE2e.save')}
        onSave={(reason) => new Promise<boolean>((res) => {
          save.mutate({
            version: d.version,
            body: { reason: reason.trim(), items: d.items.map((i) => ({ sla_code: i.sla_code, min_working_days: num(rows[i.sla_code].min), max_working_days: num(rows[i.sla_code].max) })) },
          }, { onSuccess: () => { setEdits({}); setWhy(''); res(true); }, onError: () => res(false) });
        })} />
      <h2 className="font-bold">{t('slaE2e.title')}</h2>
      <p className="text-sm text-mute">{t('slaE2e.note')}</p>
      <div className="overflow-x-auto" role="region" tabIndex={0} aria-label={t('slaE2e.title')}>
        <table className="w-full text-sm">
          <caption className="sr-only">{t('slaE2e.title')}</caption>
          <thead className="text-mute"><tr>{['code', 'applies', 'from_to', 'min', 'max'].map((k) => <th key={k} className="p-2 text-start">{t(`slaE2e.${k}`)}</th>)}</tr></thead>
          <tbody>
            {d.items.map((i) => (
              <tr key={i.sla_code} className="border-t border-line" data-testid={`sla-e2e-${i.sla_code}`}>
                <td className="p-2 font-mono">{i.sla_code}</td>
                <td className="p-2">{i.applies_when}</td>
                <td className="p-2">{i.from_to}</td>
                <td className="p-2"><input className="input w-20" inputMode="numeric" aria-label={`${i.sla_code} ${t('slaE2e.min')}`} data-testid={`sla-e2e-min-${i.sla_code}`} value={rows[i.sla_code]?.min ?? ''} onChange={(e) => set(i.sla_code, 'min', e.target.value)} /></td>
                <td className="p-2"><input className="input w-20" inputMode="numeric" aria-label={`${i.sla_code} ${t('slaE2e.max')}`} data-testid={`sla-e2e-max-${i.sla_code}`} value={rows[i.sla_code]?.max ?? ''} onChange={(e) => set(i.sla_code, 'max', e.target.value)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">{t('slaE2e.reason')}<input className="input mt-1 block w-72" data-testid="sla-e2e-reason" value={why} onChange={(e) => setWhy(e.target.value)} /></label>
        <button type="button" className="btn btn-accent" data-testid="sla-e2e-save" disabled={bad || why.trim().length < 3 || save.isPending} onClick={submit}>{t('slaE2e.save')}</button>
      </div>
    </section>
  );
}
