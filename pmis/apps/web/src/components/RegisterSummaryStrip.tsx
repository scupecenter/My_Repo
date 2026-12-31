import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useNcrReport, useTrainingNeeds, useWorkOrderSummary } from '@/api/registers';

/**
 * DOM-29: the NCR report and the corrective work order summary were
 * computed by the API but shown nowhere. These strips/cards read the
 * same two endpoints (GET /registers/quality/ncr-report and
 * GET /registers/corrective_work_orders/summary) under the caller's
 * own register scope, so the numbers match the filtered lists below
 * them. A caller without the register view gets no strip (the query
 * fails closed and nothing is rendered).
 */
function Stat({ label, value, testid }: { label: string; value: number; testid: string }) {
  return (
    <span className="inline-flex items-baseline gap-1" data-testid={testid}>
      <b className="text-lg">{value}</b>
      <span className="text-mute">{label}</span>
    </span>
  );
}

export function NcrSummaryStrip() {
  const { t } = useTranslation();
  const q = useNcrReport();
  if (!q.data) return null;
  const d = q.data;
  const repeatCount = d.repeat_groups.reduce((n, g) => n + g.count, 0);
  const topContractors = Object.entries(d.by_contractor)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  return (
    <section className="card space-y-2 p-3" data-testid="ncr-summary-strip" aria-label={t('registers.ncr_title')}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <b>{t('registers.ncr_title')}</b>
        <Stat label={t('registers.ncr_open')} value={d.open.length} testid="ncr-open" />
        <Stat label={t('registers.ncr_overdue')} value={d.overdue.length} testid="ncr-overdue" />
        <Stat label={t('registers.ncr_repeat_groups')} value={d.repeat_groups.length} testid="ncr-repeat-groups" />
        <Stat label={t('registers.ncr_repeat_records')} value={repeatCount} testid="ncr-repeat-records" />
        <Stat label={t('registers.ncr_escalations')} value={d.escalations.length} testid="ncr-escalations" />
      </div>
      {topContractors.length > 0 && (
        <p className="text-sm text-mute" data-testid="ncr-by-contractor">
          {t('registers.ncr_by_contractor')}:{' '}
          {topContractors.map(([name, n]) => `${name} (${n})`).join(' · ')}
        </p>
      )}
      {d.repeat_groups.length > 0 && (
        <ul className="list-disc ps-5 text-sm" data-testid="ncr-repeat-list">
          {d.repeat_groups.map((g) => (
            <li key={g.key}>
              {g.key} — {t('registers.ncr_repeat_count', { count: g.count })}: {g.codes.join(', ')}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WorkOrderSummaryStrip() {
  const { t } = useTranslation();
  const q = useWorkOrderSummary();
  if (!q.data) return null;
  const d = q.data;
  return (
    <section className="card space-y-2 p-3" data-testid="wo-summary-strip" aria-label={t('registers.wo_title')}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <b>{t('registers.wo_title')}</b>
        <Stat label={t('registers.wo_total')} value={d.total} testid="wo-total" />
        <Stat label={t('registers.wo_open')} value={d.open} testid="wo-open" />
        <Stat label={t('registers.wo_closed')} value={d.closed} testid="wo-closed" />
        <Stat label={t('registers.wo_sla_breached')} value={d.sla_breached} testid="wo-sla-breached" />
        <Stat label={t('registers.wo_esar_pending')} value={d.esar_pending} testid="wo-esar-pending" />
        <Stat label={t('registers.wo_performance_low')} value={d.performance_low} testid="wo-performance-low" />
      </div>
      <p className="text-sm text-mute" data-testid="wo-by-status">
        {Object.entries(d.by_status).map(([name, n]) => `${name} (${n})`).join(' · ')}
      </p>
    </section>
  );
}

/** DOM-29 dashboard cards: the same two summaries, linked to their registers. */
export function QualityDashboardCards() {
  const { t } = useTranslation();
  const ncr = useNcrReport();
  const wo = useWorkOrderSummary();
  if (!ncr.data && !wo.data) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid="quality-dashboard-cards">
      {ncr.data && (
        <section className="card space-y-2 p-4" data-testid="dash-card-ncr">
          <h2 className="font-bold">{t('registers.ncr_title')}</h2>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <Stat label={t('registers.ncr_open')} value={ncr.data.open.length} testid="dash-ncr-open" />
            <Stat label={t('registers.ncr_overdue')} value={ncr.data.overdue.length} testid="dash-ncr-overdue" />
            <Stat label={t('registers.ncr_repeat_groups')} value={ncr.data.repeat_groups.length} testid="dash-ncr-repeat" />
          </div>
          <Link className="text-sm text-link underline" to="/registers/quality" data-testid="dash-ncr-link">
            {t('registers.ncr_open_register')}
          </Link>
        </section>
      )}
      {wo.data && (
        <section className="card space-y-2 p-4" data-testid="dash-card-wo">
          <h2 className="font-bold">{t('registers.wo_title')}</h2>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <Stat label={t('registers.wo_open')} value={wo.data.open} testid="dash-wo-open" />
            <Stat label={t('registers.wo_sla_breached')} value={wo.data.sla_breached} testid="dash-wo-sla" />
            <Stat label={t('registers.wo_esar_pending')} value={wo.data.esar_pending} testid="dash-wo-esar" />
          </div>
          <Link className="text-sm text-link underline" to="/registers/corrective_work_orders" data-testid="dash-wo-link">
            {t('registers.wo_open_register')}
          </Link>
        </section>
      )}
    </div>
  );
}

/** DOM-31: training need list above the Staff Competencies register. */
export function TrainingNeedsStrip() {
  const { t } = useTranslation();
  const q = useTrainingNeeds();
  if (!q.data) return null;
  const d = q.data;
  return (
    <section className="card space-y-2 p-3" data-testid="training-needs-strip" aria-label={t('registers.training_title')}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <b>{t('registers.training_title')}</b>
        <Stat label={t('registers.training_expired')} value={d.summary.expired} testid="training-expired" />
        <Stat label={t('registers.training_7')} value={d.summary.expiring_7} testid="training-7" />
        <Stat label={t('registers.training_30')} value={d.summary.expiring_30} testid="training-30" />
        <Stat label={t('registers.training_60')} value={d.summary.expiring_60} testid="training-60" />
      </div>
      {d.items.length === 0
        ? <p className="text-sm text-mute" data-testid="training-none">{t('registers.training_none')}</p>
        : (
          <ul className="list-disc ps-5 text-sm" data-testid="training-needs-list">
            {d.items.slice(0, 20).map((i) => (
              <li key={i.record_id}>
                <b>{i.competency ?? ''}</b> — {i.holder_name ?? ''} · {i.expiry_date} ·{' '}
                {t('registers.training_days_left', { days: i.days_left })}
                {i.manager_name ? ` · ${t('registers.training_manager')}: ${i.manager_name}` : ''}
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
