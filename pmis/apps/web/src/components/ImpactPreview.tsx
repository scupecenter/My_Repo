import { useTranslation } from 'react-i18next';
import { useImpactPreview, type ExpiryRadarImpactPreview, type HealthBandsImpactPreview } from '@/api/settingImpact';
import type { ContractorImpactPreview, IdleImpactPreview, WipImpactPreview } from '@/api/types';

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

export function HealthBandsImpact({ green, amber }: { green: number; amber: number }) {
  const { t, i18n } = useTranslation();
  const q = useImpactPreview<HealthBandsImpactPreview>('dashboard.health_bands', { green, amber });
  if (q.isPending) return <p className="text-sm text-mute" role="status" data-testid="impact-loading">{t('impact.loading')}</p>;
  if (q.isError || !q.data) return <p className="text-sm text-mute" data-testid="impact-unavailable">{t('impact.unavailable')}</p>;
  const d = q.data;
  const band = (b: string) => t(`impact.band_${b}`, { defaultValue: b });
  const name = (s: HealthBandsImpactPreview['samples'][number]) => (i18n.language === 'ar' && s.name_ar) || s.name_en || String(s.region_id);
  return (
    <div className="space-y-1 rounded border border-line p-3 text-sm" data-testid="impact-bands">
      <h3 className="font-semibold">{t('impact.title')}</h3>
      {d.snapshot_date === null ? <p data-testid="impact-bands-none">{t('impact.bands_none')}</p> : (
        <>
          <p data-testid="impact-bands-summary">{t('impact.bands_summary', { date: d.snapshot_date, regions: d.regions, green: d.after.green, amber: d.after.amber, red: d.after.red })}</p>
          <p data-testid="impact-bands-change">{t('impact.bands_change', { changed: d.changed, green: d.now.green, amber: d.now.amber, red: d.now.red })}</p>
          {d.global && <p data-testid="impact-bands-global">{t('impact.bands_global', { score: d.global.score, from: band(d.global.from), to: band(d.global.to) })}</p>}
          {d.samples.length > 0 && (
            <ul className="list-disc ps-5" data-testid="impact-bands-samples">
              {d.samples.map((x) => <li key={x.region_id}><bdi>{name(x)}</bdi> ({x.score}): {band(x.from)} → {band(x.to)}</li>)}
            </ul>
          )}
        </>
      )}
      <p className="text-xs text-mute">{t('impact.bands_note')}</p>
    </div>
  );
}

export function ExpiryRadarImpact({ enabled, registers }: { enabled: boolean; registers: unknown[] }) {
  const { t } = useTranslation();
  const q = useImpactPreview<ExpiryRadarImpactPreview>('expiry.radar', { enabled, registers });
  if (q.isPending) return <p className="text-sm text-mute" role="status" data-testid="impact-loading">{t('impact.loading')}</p>;
  if (q.isError || !q.data) return <p className="text-sm text-mute" data-testid="impact-unavailable">{t('impact.unavailable')}</p>;
  const d = q.data;
  const changed = d.items.filter((i) => i.newly > 0 || i.left > 0);
  return (
    <div className="space-y-1 rounded border border-line p-3 text-sm" data-testid="impact-radar">
      <h3 className="font-semibold">{t('impact.title')}</h3>
      <p data-testid="impact-radar-summary">{t('impact.radar_summary', { now: d.now, after: d.after })}</p>
      {changed.length > 0 && (
        <ul className="list-disc ps-5" data-testid="impact-radar-items">
          {changed.map((i) => <li key={`${i.register_key}.${i.field}`}><span dir="ltr">{i.register_key}.{i.field}</span>: {t('impact.radar_item', { now: i.now, after: i.after, newly: i.newly, left: i.left })}</li>)}
        </ul>
      )}
      <p className="text-xs text-mute">{t('impact.radar_note')}</p>
    </div>
  );
}
