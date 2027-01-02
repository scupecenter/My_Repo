import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { FACTORS, useCompanyScoreSettings, useSetCompanyScoreSettings, type ScoreSettings, type ScoreSettingsInput } from '@/api/companyScore';
import { errText, FormDialog } from '@/components/FormDialog';
import { CustomFactorsSettings } from '@/components/CustomFactorsSettings';
import { FreezeMonth } from '@/components/ScoreHistory';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

type Form = Record<string, string>;
const OTHER = ['delay_ceiling', 'grace_days', 'cost_ceiling_pct'] as const;
const toForm = (s: ScoreSettings): Form => ({ ...Object.fromEntries(FACTORS.map((f) => [`w_${f}`, String(s.weights[f])])), ...Object.fromEntries(OTHER.map((k) => [k, String(s[k])])), adjust_bound: String(s.adjust_bound) });
const whole = (v: string, lo: number, hi: number) => v.trim() !== '' && Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi;

/** Settings, Registers, Contractors: weights and limits of the company score (K5); read only unless the caller can edit. */
export function CompanyScoreSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCompanyScoreSettings(), set = useSetCompanyScoreSettings();
  const [f, setF] = useState<Form | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-company-score"><QueryFallback queries={[q]} testid="cscore-loading" /></section>;
  const v = f ?? toForm(q.data);
  const total = FACTORS.reduce((a, k) => a + (Number(v[`w_${k}`]) || 0), 0);
  const bad = total !== 100 || FACTORS.some((k) => !whole(v[`w_${k}`]!, 0, 100)) || ![5, 10, 20, 100].includes(Number(v.adjust_bound)) || !whole(v.delay_ceiling!, 1, 3650) || !whole(v.grace_days!, 0, 365) || !whole(v.cost_ceiling_pct!, 1, 100);
  const body = (): ScoreSettingsInput => ({
    weights: Object.fromEntries(FACTORS.map((k) => [k, Number(v[`w_${k}`])])) as ScoreSettingsInput['weights'],
    adjust_bound: Number(v.adjust_bound), delay_ceiling: Number(v.delay_ceiling), grace_days: Number(v.grace_days), cost_ceiling_pct: Number(v.cost_ceiling_pct),
  });
  const ro = !q.data.can_edit;
  return (
    <>
    <section className="card space-y-3 p-4" data-testid="page-company-score">
      <h2 className="font-bold">{t('companyScore.settings_title')}</h2>
      <p className="text-sm text-mute">{t('companyScore.settings_note')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {FACTORS.map((k) => (
          <label key={k} className="text-sm font-semibold">{t(`companyScore.f_${k}`)}
            <input type="number" min={0} max={100} disabled={ro} className="input mt-1 font-normal" data-testid={`cscore-w-${k}`} value={v[`w_${k}`]} onChange={(e) => setF({ ...v, [`w_${k}`]: e.target.value })} /></label>
        ))}
      </div>
      <p className={total === 100 ? 'text-sm text-mute' : 'text-sm text-lateInk'} role={total === 100 ? undefined : 'alert'} data-testid="cscore-sum">{t('companyScore.sum', { n: total })}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">{t('companyScore.s_adjust_bound')}
          <Select disabled={ro} className="input mt-1 font-normal" data-testid="cscore-adjust_bound" value={v.adjust_bound} onChange={(e) => setF({ ...v, adjust_bound: e.target.value })}>
            {[5, 10, 20, 100].map((n) => <option key={n} value={n}>{n === 100 ? t('companyScore.cap_none') : `± ${n}`}</option>)}
          </Select></label>
        {OTHER.map((k) => (
          <label key={k} className="text-sm font-semibold">{t(`companyScore.s_${k}`)}
            <input type="number" disabled={ro} className="input mt-1 font-normal" data-testid={`cscore-${k}`} value={v[k]} onChange={(e) => setF({ ...v, [k]: e.target.value })} /></label>
        ))}
      </div>
      {!ro && <button className="btn btn-accent" data-testid="cscore-save" data-sui-save="" disabled={bad || !f} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={!!f && !bad && !ro} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data.version, body: { ...body(), reason } }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {!ro && <button type="button" className="btn btn-accent" data-testid="cscore-save" disabled={bad || !f} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cscore-dialog" title={t('companyScore.settings_title')} busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data.version, body: { ...body(), reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
      {!ro && <FreezeMonth />}
    </section>
    <CustomFactorsSettings />
    </>
  );
}
