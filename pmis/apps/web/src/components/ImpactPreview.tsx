import { useTranslation } from 'react-i18next';
import { useImpactPreview } from '@/api/settingImpact';
import type { ContractorImpactPreview, GecolImpactPreview, IdleImpactPreview, WipImpactPreview } from '@/api/types';

/**
 * Affected-preview inside the confirm step of a risky setting (SL-7, 0.15.941): the counts the value about to be saved would change on live data. It never blocks the save and stores nothing.
 * If the preview cannot be read (no right, no sites view) the step says so and the save stays as it was.
 */
export function IdleImpact({ enabled, days }: { enabled: boolean; days: number }) {
  const { t } = useTranslation();
  const q = useImpactPreview<IdleImpactPreview>('tasks.idle_alert', { enabled, working_days: days });
  if (q.isPending) return <p className="text-sm text-mute" role="status" data-testid="impact-loading">{t('impact.loading')}</p>;
  if (q.isError || !q.data) return <p className="text-sm text-mute" data-testid="impact-unavailable">{t('impact.unavailable')}</p>;
  const d = q.data;
  return (
    <div className="space-y-1 rounded border border-line p-3 text-sm" data-testid="impact-idle">
      <h3 className="font-semibold">{t('impact.title')}</h3>
      <p data-testid="impact-idle-summary">{t('impact.idle_summary', { open: d.open_tasks, now: d.idle_now, after: d.idle_after })}</p>
      <p data-testid="impact-idle-change">{t('impact.idle_change', { added: d.newly_idle, removed: d.no_longer_idle })}</p>
      {d.samples.length > 0 && (
        <ul className="list-disc ps-5" data-testid="impact-idle-samples">
          {d.samples.map((s) => <li key={s.task_id}><span dir="ltr">{s.label}</span> ({t('impact.idle_days', { count: s.working_days })})</li>)}
        </ul>
      )}
      <p className="text-xs text-mute">{t('impact.note')}</p>
    </div>
  );
}

export function WipImpact({ limits }: { limits: Record<string, number | null> }) {
  const { t, i18n } = useTranslation();
  const q = useImpactPreview<WipImpactPreview>('kanban.wip_limits', { limits });
  if (q.isPending) return <p className="text-sm text-mute" role="status" data-testid="impact-loading">{t('impact.loading')}</p>;
  if (q.isError || !q.data) return <p className="text-sm text-mute" data-testid="impact-unavailable">{t('impact.unavailable')}</p>;
  const d = q.data;
  const changed = d.columns.filter((c) => c.over_now !== c.over_after);
  const name = (c: (typeof d.columns)[number]) => (i18n.language === 'ar' && c.name_ar) || t(`stage.${c.key}`, { defaultValue: c.name_en });
  return (
    <div className="space-y-1 rounded border border-line p-3 text-sm" data-testid="impact-wip">
      <h3 className="font-semibold">{t('impact.title')}</h3>
      <p data-testid="impact-wip-summary">{t('impact.wip_summary', { added: d.newly_over, removed: d.no_longer_over, over: d.over_after })}</p>
      {changed.length > 0 && (
        <ul className="list-disc ps-5" data-testid="impact-wip-columns">
          {changed.map((c) => <li key={c.key}>{name(c)}: {t('impact.wip_column', { count: c.count, limit: c.limit_after ?? t('board.wip_none') })}{' '}{c.over_after ? t('impact.wip_over') : t('impact.wip_under')}</li>)}
        </ul>
      )}
      <p className="text-xs text-mute">{t('impact.note')}</p>
    </div>
  );
}

/** The GECOL order warnings (migration 3823): how many GECOL records warn now and how many would warn under the config about to be saved. */
export function GecolImpact({ cfg }: { cfg: { enabled: boolean; chains: string[][]; billing_after: string | null } }) {
  const { t } = useTranslation();
  const q = useImpactPreview<GecolImpactPreview>('gecol.order_warnings', { enabled: cfg.enabled, chains: cfg.chains, billing_after: cfg.billing_after });
  if (q.isPending) return <p className="text-sm text-mute" role="status" data-testid="impact-loading">{t('impact.loading')}</p>;
  if (q.isError || !q.data) return <p className="text-sm text-mute" data-testid="impact-unavailable">{t('impact.unavailable')}</p>;
  const d = q.data;
  return (
    <div className="space-y-1 rounded border border-line p-3 text-sm" data-testid="impact-gecol">
      <h3 className="font-semibold">{t('impact.title')}</h3>
      <p data-testid="impact-gecol-summary">{t('impact.gecol_summary', { records: d.records, now: d.warn_now, after: d.warn_after })}</p>
      <p data-testid="impact-gecol-change">{t('impact.gecol_change', { added: d.newly_warned, removed: d.cleared })}</p>
      {d.samples.length > 0 && (
        <ul className="list-disc ps-5" data-testid="impact-gecol-samples">
          {d.samples.map((s) => <li key={s.record_id}><bdi>{s.label}</bdi>: {t('impact.gecol_sample', { before: s.before, after: s.after })}</li>)}
        </ul>
      )}
      <p className="text-xs text-mute">{t('impact.note')}</p>
    </div>
  );
}

export function ContractorImpact({ thresholds }: { thresholds: Record<string, unknown> }) {
  const { t } = useTranslation();
  const q = useImpactPreview<ContractorImpactPreview>('contractors.performance', { thresholds });
  if (q.isPending) return <p className="text-sm text-mute" role="status" data-testid="impact-loading">{t('impact.loading')}</p>;
  if (q.isError || !q.data) return <p className="text-sm text-mute" data-testid="impact-unavailable">{t('impact.unavailable')}</p>;
  const d = q.data;
  return (
    <div className="space-y-1 rounded border border-line p-3 text-sm" data-testid="impact-contractors">
      <h3 className="font-semibold">{t('impact.title')}</h3>
      <p data-testid="impact-contractors-summary">{t('impact.cperf_summary', { total: d.contractors, red: d.after.red, amber: d.after.amber, ok: d.after.ok, none: d.after.insufficient })}</p>
      <p data-testid="impact-contractors-change">{t('impact.cperf_change', { changed: d.changed, red: d.now.red, amber: d.now.amber })}</p>
      {d.samples.length > 0 && (
        <ul className="list-disc ps-5" data-testid="impact-contractors-samples">
          {d.samples.map((s) => <li key={s.party_id}><bdi>{s.name}</bdi>: {t(`contractorPerf.level_${s.from}`, { defaultValue: s.from })} → {t(`contractorPerf.level_${s.to}`, { defaultValue: s.to })}</li>)}
        </ul>
      )}
      <p className="text-xs text-mute">{t('impact.note')}</p>
    </div>
  );
}
