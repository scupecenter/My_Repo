import { useTranslation } from 'react-i18next';
import type { Region, SiteDetail } from '@/api/types';
import { summarizePipeline } from '@/lib/siteSummary';

/**
 * Data-entry item 13 (0.15.733): the one-page printable site sheet, spec pmis/docs/plans/2026-11-28-site-sheet.md.
 * Rendered inside the site page but shown only in print (`hidden print:block`; the print rule in styles/index.css hides
 * the rest of the page). The "Print sheet" action on the site page calls window.print(). No new endpoint: the sheet reads
 * the site page's own loaded data. Every label comes from the i18n tables, English and Arabic, and the sheet follows the
 * document direction, so Arabic prints right-to-left with no extra code.
 */
export function SiteSheet({ s, region }: { s: SiteDetail; region?: Region }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const sum = summarizePipeline(s.pipeline);
  const today = new Date().toISOString().slice(0, 10);
  const none = t('siteSheet.none');
  const num = (v: number | null | undefined) => (v ?? 0).toString();
  const coords = s.latitude != null && s.longitude != null ? `${s.latitude}, ${s.longitude}` : null;
  const row = (label: string, value: string | null | undefined, testid: string) => (
    <div className="site-sheet-row" key={testid}>
      <dt>{label}</dt>
      <dd data-testid={testid}>{value || none}</dd>
    </div>
  );
  const stageName = sum.current ? ((ar && sum.current.name_ar) || sum.current.name_en) : null;
  const nextName = sum.nextPlanned ? ((ar && sum.nextPlanned.node.name_ar) || sum.nextPlanned.node.name_en) : null;
  return (
    <div data-sheet="1" data-testid="site-sheet" className="site-sheet hidden print:block">
      <h1 data-testid="site-sheet-title">{t('siteSheet.title')}</h1>
      <p className="site-sheet-name">
        <span className="mono" data-testid="site-sheet-code">{s.site_code}</span> {s.name}
        {s.name_ar ? <span dir="rtl" lang="ar"> · {s.name_ar}</span> : null}
      </p>
      <h2>{t('siteSheet.identity')}</h2>
      <dl data-testid="site-sheet-identity">
        {row(t('siteSheet.region'), (ar && region?.name_ar) || region?.name_en, 'site-sheet-region')}
        {row(t('siteSheet.sub_region'), s.sub_region, 'site-sheet-sub-region')}
        {row(t('siteSheet.cluster'), s.cluster_code, 'site-sheet-cluster')}
        {row(t('siteSheet.coords'), coords, 'site-sheet-coords')}
        {row(t('siteSheet.site_type'), s.site_type, 'site-sheet-type')}
        {row(t('siteSheet.address'), s.address, 'site-sheet-address')}
        {row(t('siteSheet.tower_owner'), s.tower_owner, 'site-sheet-owner')}
      </dl>
      <h2>{t('siteSheet.status')}</h2>
      <dl data-testid="site-sheet-status">
        {row(t('siteSheet.current_stage'), stageName, 'site-sheet-stage')}
        {row(t('siteSheet.progress'), t('siteSheet.progress_v', { done: sum.done, total: sum.total }), 'site-sheet-progress')}
        {row(t('siteSheet.late_stages'), num(sum.late.length), 'site-sheet-late-stages')}
      </dl>
      <h2>{t('siteSheet.dates')}</h2>
      <dl data-testid="site-sheet-dates">
        {row(t('siteSheet.stage_planned'), sum.current?.planned_date, 'site-sheet-stage-planned')}
        {row(t('siteSheet.stage_actual'), sum.current?.actual_date, 'site-sheet-stage-actual')}
        {row(t('siteSheet.next_planned'), sum.nextPlanned ? `${nextName}: ${sum.nextPlanned.date}` : null, 'site-sheet-next')}
      </dl>
      <h2>{t('siteSheet.open_work')}</h2>
      <dl data-testid="site-sheet-open">
        {row(t('siteSheet.late_tasks'), num(s.late_task_count), 'site-sheet-late-tasks')}
        {row(t('siteSheet.waiting_approvals'), num(s.waiting_approval_count), 'site-sheet-waiting')}
        {row(t('siteSheet.open_snags'), num(s.counts?.open_snags), 'site-sheet-snags')}
        {row(t('siteSheet.open_issues'), num(s.counts?.open_issues), 'site-sheet-issues')}
        {row(t('siteSheet.missing_docs'), num(s.counts?.documents_missing), 'site-sheet-docs')}
      </dl>
      <p className="site-sheet-footer" data-testid="site-sheet-footer">{t('siteSheet.footer', { date: today, code: s.site_code })}</p>
    </div>
  );
}
