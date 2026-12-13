import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScoreTrend } from '@/components/ScoreHistory';
import { ApiError } from '@/api/client';
import { FACTORS, useCompanyScore, useCompanyScoreSettings, useSetCompanyScoreAdjustment, type CompanyScore } from '@/api/companyScore';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { useRagThresholds } from '@/api/ragThresholds';
import { ragContext } from '@/lib/rag';
import { scoreTone } from '@/lib/companyScoreGroups';

const tone = (v: number | null) => (v === null ? 'bg-card2 text-mute' : v >= 75 ? 'bg-card2' : 'bg-lateBg text-lateInk');

/** The score of one company with the figures behind it (K5). Mounted on the company page (Score tab); also the detail of a ranking row. */
export function CompanyScoreBody({ s, bound }: { s: CompanyScore; bound?: number }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const settings = useCompanyScoreSettings();
  const rankingCtx = ragContext(useRagThresholds().data?.items, 'contractor_ranking');
  const set = useSetCompanyScoreAdjustment();
  const [open, setOpen] = useState(false);
  const [points, setPoints] = useState('0');
  const b = bound ?? settings.data?.adjust_bound ?? 10;
  const n = Number(points);
  const bad = !Number.isInteger(n) || Math.abs(n) > b;
  const fl = s.flow;
  return (
    <div className="space-y-3" data-testid={`score-${s.name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`chip text-lg font-bold ${scoreTone(s.total, rankingCtx)}`} data-testid="score-total" data-total={s.total ?? ''}>{s.total === null ? t('companyScore.no_data') : `${s.total} / 100`}</span>
        {s.manual && s.adjustment && <span className="chip bg-card2" data-testid="score-manual">{t('companyScore.manual_badge', { points: s.adjustment.points > 0 ? `+${s.adjustment.points}` : s.adjustment.points })}</span>}
        {s.adjustment && <span className="text-sm text-mute">{s.adjustment.reason}</span>}
        {settings.data?.can_edit && <button className="btn ms-auto" data-testid="score-adjust" onClick={() => setOpen(true)}>{t('companyScore.adjust')}</button>}
      </div>
      <table className="w-full text-sm">
        <thead className="text-mute"><tr><th className="p-2 text-start">{t('companyScore.factor')}</th><th className="p-2 text-start">{t('companyScore.value')}</th><th className="p-2 text-start">{t('companyScore.weight')}</th></tr></thead>
        <tbody>
          {FACTORS.map((f) => {
            const l = s.factors.find((x) => x.factor === f);
            return (
              <tr key={f} className="border-t border-line" data-testid={`factor-${f}`}>
                <td className="p-2">{t(`companyScore.f_${f}`)}</td>
                <td className="p-2"><span className={`chip ${tone(l?.value ?? null)}`}>{l?.value === null || !l ? t('companyScore.no_data') : l.value}</span></td>
                <td className="p-2">{l && l.value !== null ? `${l.used_weight}%` : '—'}</td>
              </tr>
            );
          })}
          {s.factors.filter((l) => !(FACTORS as readonly string[]).includes(l.factor)).map((l) => (
            <tr key={l.factor} className="border-t border-line" data-testid={`factor-${l.factor}`}>
              <td className="p-2">{(i18n.language === 'ar' ? l.label_ar : l.label_en) ?? l.factor} <span className="chip bg-card2">{t('companyScore.custom_badge')}</span></td>
              <td className="p-2"><span className={`chip ${tone(l.value)}`}>{l.value === null ? t('companyScore.no_data') : l.value}</span></td>
              <td className="p-2">{l.value !== null ? `${l.used_weight}%` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="space-y-1 text-xs text-mute" data-testid="score-flow">
        <li>{t('companyScore.flow_tasks', { late: fl.late_tasks, total: fl.tasks, days: fl.late_days })}</li>
        <li>{t('companyScore.flow_sites', { good: fl.started_in_time, total: fl.sites })}</li>
        {fl.avg_days_assigned_to_access !== null && <li>{t('companyScore.flow_assigned', { n: fl.avg_days_assigned_to_access })}</li>}
        {fl.avg_days_access_to_start !== null && <li>{t('companyScore.flow_start', { n: fl.avg_days_access_to_start })}</li>}
        {fl.delay_cost !== null && <li>{t('companyScore.flow_cost', { cost: fl.delay_cost, cur: fl.currency ?? '' })}</li>}
      </ul>
      <ScoreTrend partyId={s.party_id} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="score-dialog" title={t('companyScore.adjust')} busy={set.isPending} disabled={bad}
          error={set.isError ? errText(set.error instanceof ApiError ? set.error : null, t) : null}
          onSubmit={(reason) => set.mutate({ id: s.party_id, points: n, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })}>
          <label className="block text-sm font-semibold">{t('companyScore.points', { max: b })}
            <input type="number" min={-b} max={b} className="input mt-1" data-testid="score-points" value={points} onChange={(e) => setPoints(e.target.value)} /></label>
        </FormDialog>
      )}
    </div>
  );
}

export function CompanyScoreCard({ partyId }: { partyId: string }) {
  const { t } = useTranslation();
  const q = useCompanyScore(partyId);
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  return (
    <section className="card space-y-2 p-4" data-testid="company-score">
      <h2 className="font-bold">{t('companyScore.title')}</h2>
      <p className="text-sm text-mute">{t('companyScore.note')}</p>
      {q.data && <CompanyScoreBody s={q.data} bound={q.data.adjust_bound} />}
    </section>
  );
}
