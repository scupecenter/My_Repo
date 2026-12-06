import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDailyPlanCapacitySettings, useSetDailyPlanCapacitySettings, type DailyPlanCapacitySettings as Cfg } from '@/api/dailyPlan';
import { useRegions } from '@/api/sites';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { FieldErr } from './Calendar';

/** The form keeps text so an empty box means "no limit" (null) and a number is checked by the server (1 to 500). */
interface Form { region: string; contractor: string; regions: Record<string, { sites: string; contractor: string }> }
const txt = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const num = (v: string): number | null => (v.trim() === '' ? null : Number(v));
const toForm = (c: Cfg): Form => ({
  region: txt(c.max_sites_per_region), contractor: txt(c.max_sites_per_contractor),
  regions: Object.fromEntries(Object.entries(c.regions ?? {}).map(([k, v]) => [k, { sites: txt(v?.max_sites), contractor: txt(v?.max_sites_per_contractor) }])),
});
const toBody = (f: Form) => ({
  max_sites_per_region: num(f.region), max_sites_per_contractor: num(f.contractor),
  regions: Object.fromEntries(Object.entries(f.regions).filter(([, v]) => v.sites.trim() !== '' || v.contractor.trim() !== '').map(([k, v]) => [k, { max_sites: num(v.sites), max_sites_per_contractor: num(v.contractor) }])),
});

/** Settings > My Work > Daily Plan > capacity limits (R2-9): sites per region and per contractor in a day, with an optional limit per region. A limit only informs the plan. */
export function DailyPlanCapacitySettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useDailyPlanCapacitySettings(), set = useSetDailyPlanCapacitySettings();
  const regions = useRegions();
  const [form, setForm] = useState<Form | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return q.isError
    ? <p role="alert" className="text-mute" data-testid="dpc-loading">{errText(q.error, t)}</p>
    : <p className="text-mute" data-testid="dpc-loading">{t('common.loading')}</p>;
  const f = form ?? toForm(q.data);
  const errs = fieldErrors(set.error);
  const rowOf = (id: number) => f.regions[String(id)] ?? { sites: '', contractor: '' };
  const setRow = (id: number, v: Partial<{ sites: string; contractor: string }>) => setForm({ ...f, regions: { ...f.regions, [String(id)]: { ...rowOf(id), ...v } } });
  const save = (reason: string, ok: () => void, fail: () => void) => set.mutate({ version: q.data.version, reason, ...toBody(f) }, { onSuccess: ok, onError: fail });
  return (
    <section className="card space-y-3 p-4" data-testid="page-daily-plan-capacity-settings">
      <div className="space-y-1">
        <h2 className="font-bold">{t('dailyPlanCapacity.title')}</h2>
        <p className="text-sm text-mute">{t('dailyPlanCapacity.note')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">{t('dailyPlanCapacity.per_region')}
          <input type="number" min={1} max={500} className="input mt-1 font-normal" data-testid="dpc-region" value={f.region} placeholder={t('dailyPlanCapacity.no_limit')} onChange={(e) => setForm({ ...f, region: e.target.value })} />
          <FieldErr errs={errs} path="/max_sites_per_region" />
        </label>
        <label className="text-sm font-semibold">{t('dailyPlanCapacity.per_contractor')}
          <input type="number" min={1} max={500} className="input mt-1 font-normal" data-testid="dpc-contractor" value={f.contractor} placeholder={t('dailyPlanCapacity.no_limit')} onChange={(e) => setForm({ ...f, contractor: e.target.value })} />
          <FieldErr errs={errs} path="/max_sites_per_contractor" />
        </label>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('dailyPlanCapacity.by_region')}</legend>
        <p className="text-xs text-mute">{t('dailyPlanCapacity.by_region_hint')}</p>
        <ul className="space-y-2">
          {(regions.data ?? []).map((r) => {
            const name = (i18n.language === 'ar' && r.name_ar) || r.name_en || r.code;
            const v = rowOf(r.id);
            return (
              <li key={r.id} className="grid items-center gap-2 text-sm sm:grid-cols-3" data-testid={`dpc-row-${r.id}`}>
                <span className="font-semibold">{name}</span>
                <input type="number" min={1} max={500} className="input" aria-label={t('dailyPlanCapacity.region_sites', { region: name })} data-testid={`dpc-region-${r.id}`} value={v.sites}
                  placeholder={t('dailyPlanCapacity.default')} onChange={(e) => setRow(r.id, { sites: e.target.value })} />
                <input type="number" min={1} max={500} className="input" aria-label={t('dailyPlanCapacity.region_contractor', { region: name })} data-testid={`dpc-contractor-${r.id}`} value={v.contractor}
                  placeholder={t('dailyPlanCapacity.default')} onChange={(e) => setRow(r.id, { contractor: e.target.value })} />
              </li>
            );
          })}
        </ul>
        <FieldErr errs={errs} path="/regions" />
      </fieldset>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="dpc-save" onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!form} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save(reason, () => res(true), () => res(false)))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dpc-dialog" title={t('dailyPlanCapacity.title')} busy={set.isPending} error={set.isError && !Object.keys(errs).length ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason, () => { toast(t('settings.audited')); setOpen(false); setForm(null); }, () => setOpen(false))} />
      )}
    </section>
  );
}
