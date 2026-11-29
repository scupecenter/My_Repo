import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { useContractorPerfThresholds, useSetContractorPerfThresholds } from '@/api/settings';
import type { ContractorPerformanceSettings } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { QueryFallback } from '@/components/States';

type Pairs = 'snag_overdue_pct' | 'snag_return_pct' | 'quality_fail_pct' | 'contract_expiry_days';
const PAIRS: Pairs[] = ['snag_overdue_pct', 'snag_return_pct', 'quality_fail_pct', 'contract_expiry_days'];
type Form = Record<'min_sample' | 'delay_damage_per_day' | 'delay_damage_pct_per_day' | 'delay_damage_cap_pct' | `${Pairs}_amber` | `${Pairs}_red`, string>;

const toForm = (s: ContractorPerformanceSettings): Form => ({
  min_sample: String(s.min_sample),
  delay_damage_per_day: s.delay_damage_per_day ? String(s.delay_damage_per_day) : '',
  delay_damage_pct_per_day: s.delay_damage_pct_per_day ? String(s.delay_damage_pct_per_day) : '',
  delay_damage_cap_pct: s.delay_damage_cap_pct ? String(s.delay_damage_cap_pct) : '',
  ...Object.fromEntries(PAIRS.flatMap((k) => [[`${k}_amber`, String(s[k].amber)], [`${k}_red`, String(s[k].red)]])),
}) as Form;
const whole = (v: string, max: number) => v.trim() !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= max;

/** Settings, Registers, Contractors: the thresholds of the contractor performance view (contract 0.15.89); read only unless the caller can edit. */
export function ContractorPerfThresholds() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useContractorPerfThresholds(), set = useSetContractorPerfThresholds();
  const [f, setF] = useState<Form | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-contractor-perf"><QueryFallback queries={[q]} testid="cperf-loading" /></section>;
  const v = f ?? toForm(q.data.thresholds);
  const errs = fieldErrors(set.error);
  const max = (k: Pairs) => (k === 'contract_expiry_days' ? 365 : 100);
  const rateBad = v.delay_damage_per_day.trim() !== '' && !(Number(v.delay_damage_per_day) >= 0 && Number(v.delay_damage_per_day) <= 1_000_000_000);
  const inPct = (x: string) => x.trim() === '' || (Number(x) >= 0 && Number(x) <= 100);
  const bad = rateBad || !inPct(v.delay_damage_pct_per_day) || !inPct(v.delay_damage_cap_pct) || !whole(v.min_sample, 100) || Number(v.min_sample) < 1
    || PAIRS.some((k) => !whole(v[`${k}_amber`], max(k)) || !whole(v[`${k}_red`], max(k))
      || (k === 'contract_expiry_days' ? Number(v[`${k}_red`]) > Number(v[`${k}_amber`]) : Number(v[`${k}_red`]) < Number(v[`${k}_amber`])));
  const body = (): ContractorPerformanceSettings => ({
    min_sample: Number(v.min_sample),
    snag_overdue_pct: { amber: Number(v.snag_overdue_pct_amber), red: Number(v.snag_overdue_pct_red) },
    snag_return_pct: { amber: Number(v.snag_return_pct_amber), red: Number(v.snag_return_pct_red) },
    quality_fail_pct: { amber: Number(v.quality_fail_pct_amber), red: Number(v.quality_fail_pct_red) },
    contract_expiry_days: { amber: Number(v.contract_expiry_days_amber), red: Number(v.contract_expiry_days_red) },
    ...(Number(v.delay_damage_pct_per_day) > 0 ? { delay_damage_pct_per_day: Number(v.delay_damage_pct_per_day) } : {}),
    ...(Number(v.delay_damage_cap_pct) > 0 ? { delay_damage_cap_pct: Number(v.delay_damage_cap_pct) } : {}),
    ...(Number(v.delay_damage_per_day) > 0 ? { delay_damage_per_day: Number(v.delay_damage_per_day) } : {}),
  });
  const ro = !q.data.can_edit;
  return (
    <section className="card space-y-3 p-4" data-testid="page-contractor-perf">
      <h2 className="font-bold">{t('contractorPerf.thresholds_title')}</h2>
      <p className="text-sm text-mute">{t('contractorPerf.thresholds_note')}</p>
      <label className="block max-w-56 text-sm font-semibold">{t('contractorPerf.min_sample')}
        <input type="number" min={1} max={100} disabled={ro} className="input mt-1 font-normal" data-testid="cperf-min_sample" value={v.min_sample} onChange={(e) => setF({ ...v, min_sample: e.target.value })} /></label>
      {PAIRS.map((k) => (
        <fieldset key={k} className="flex flex-wrap items-end gap-3">
          <legend className="text-sm font-semibold">{t(`contractorPerf.${k}`)}</legend>
          <label className="text-sm">{t('contractorPerf.amber')}
            <input type="number" min={0} max={max(k)} disabled={ro} className="input mt-1 w-28" data-testid={`cperf-${k}-amber`} value={v[`${k}_amber`]} onChange={(e) => setF({ ...v, [`${k}_amber`]: e.target.value })} /></label>
          <label className="text-sm">{t('contractorPerf.red')}
            <input type="number" min={0} max={max(k)} disabled={ro} className="input mt-1 w-28" data-testid={`cperf-${k}-red`} value={v[`${k}_red`]} onChange={(e) => setF({ ...v, [`${k}_red`]: e.target.value })} /></label>
          {errs[`/thresholds/${k}`] && <p role="alert" className="text-xs text-lateInk">{t(`fieldError.${errs[`/thresholds/${k}`]}`, { defaultValue: errs[`/thresholds/${k}`] })}</p>}
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-4">
      <label className="block max-w-56 text-sm font-semibold">{t('contractorPerf.damage_pct')}
        <input type="number" min={0} max={100} step="any" disabled={ro} className="input mt-1 font-normal" data-testid="cperf-damage-pct" value={v.delay_damage_pct_per_day} onChange={(e) => setF({ ...v, delay_damage_pct_per_day: e.target.value })} /></label>
      <label className="block max-w-56 text-sm font-semibold">{t('contractorPerf.damage_cap')}
        <input type="number" min={0} max={100} step="any" disabled={ro} className="input mt-1 font-normal" data-testid="cperf-damage-cap" value={v.delay_damage_cap_pct} onChange={(e) => setF({ ...v, delay_damage_cap_pct: e.target.value })} /></label>
      </div>
      <label className="block max-w-56 text-sm font-semibold">{t('contractorPerf.damage_rate')}
        <input type="number" min={0} disabled={ro} className="input mt-1 font-normal" data-testid="cperf-damage-rate" value={v.delay_damage_per_day} onChange={(e) => setF({ ...v, delay_damage_per_day: e.target.value })} /></label>
      <p className="text-xs text-mute">{t('contractorPerf.damage_rate_note')}</p>
      {errs['/thresholds/delay_damage_per_day'] && <p role="alert" className="text-xs text-lateInk">{errs['/thresholds/delay_damage_per_day']}</p>}
      {!ro && <button className="btn btn-accent" data-testid="cperf-save" disabled={bad || !f} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={!!f} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data.version, body: { reason, thresholds: body() } }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cperf-dialog" title={t('contractorPerf.thresholds_title')} busy={set.isPending}
          error={set.isError && !Object.keys(errs).length ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data.version, body: { reason, thresholds: body() } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
