import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useFleetPmoReport, usePmoAssignmentHub, type PmoAssignmentState } from '@/api/fleet';
import { PageHeader } from '@/components/PageHeader';
import { PmoAssignmentPanel } from '@/components/PmoAssignmentPanel';
import { EmptyState, LoadingSkeleton } from '@/components/States';

const STATES: (PmoAssignmentState | 'all')[] = ['all', 'requested', 'drafting', 'ready', 'issued', 'uploaded', 'closed'];

/**
 * Assignment Hub (12432, Ahmed 2026-12-19): a PMO operational unit beside the
 * Financial Hub and the Car Hub, with its own register view, screen and request
 * inbox. The PMO Dashboard is display-only; its cards open this hub, and the work
 * (choose executor, draft, issue, stamp, upload, auto-close, return to the plan)
 * happens here through the assignment panel. Counters, next owners, escalation,
 * the vehicle/advance siblings, fleet inventory and ledger expenses are live.
 */
export function AssignmentHubPage() {
  const { t } = useTranslation();
  const [state, setState] = useState<PmoAssignmentState | 'all'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const q = usePmoAssignmentHub(state === 'all' ? undefined : state);
  const fleet = useFleetPmoReport();
  const hub = q.data;
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="assignment-hub">
      <PageHeader title={t('pmoAssignment.hub_title')} />
      <p className="text-sm text-mute">{t('pmoAssignment.hub_hint')}</p>
      {!hub && <LoadingSkeleton rows={3} />}
      {hub && (
        <>
          <section className="card flex flex-wrap gap-4 p-4" data-testid="assignment-hub-counters">
            {(['open', 'requested', 'drafting', 'ready', 'closed', 'overdue', 'escalated', 'closed_today'] as const).map((k) => (
              <div key={k} data-testid={`assignment-hub-count-${k}`}>
                <span className="text-sm text-mute">{t(`pmoAssignment.count_${k}`)}</span>{' '}
                <span className="text-lg font-bold">{hub.counters[k]}</span>
              </div>
            ))}
          </section>
          <section className="card flex flex-wrap gap-4 p-4" data-testid="assignment-hub-relations">
            <Link className="btn btn-ghost" to={hub.relations.car_hub.screen}>
              {t('pmoAssignment.car_hub', { available: hub.relations.car_hub.available_vehicles, reserved: hub.relations.car_hub.reserved_vehicles })}
            </Link>
            <Link className="btn btn-ghost" to={hub.relations.financial_hub.screen}>
              {t('pmoAssignment.financial_hub', { count: hub.relations.financial_hub.expenses.count, total: hub.relations.financial_hub.expenses.total })}
            </Link>
            {fleet.data && (
              <span className="btn btn-ghost" data-testid="assignment-hub-fleet-report">
                {t('pmoAssignment.fleet_report', { vehicles: fleet.data.vehicles, utilisation: fleet.data.utilisation_percent, overdue: fleet.data.overdue_returns.length })}
              </span>
            )}
            <Link className="btn btn-ghost" to={hub.relations.dashboard.screen}>
              {t('pmoAssignment.dashboard_display_only')}
            </Link>
          </section>
          <div className="flex flex-wrap gap-2" data-testid="assignment-hub-filters">
            {STATES.map((s) => (
              <button key={s} type="button" className="btn btn-ghost" data-testid={`assignment-hub-filter-${s}`}
                aria-pressed={state === s} onClick={() => setState(s)}>
                {t(s === 'all' ? 'pmoAssignment.count_open' : `pmoAssignment.state_${s}`)}
              </button>
            ))}
          </div>
          {hub.items.length === 0 && <EmptyState title={t('pmoAssignment.hub_title')} />}
          <div className="flex flex-col gap-2" data-testid="assignment-hub-inbox">
            {hub.items.map((item) => (
              <section key={item.record_id} className="card p-3" data-testid={`assignment-hub-item-${item.record_id}`} data-state={item.state}>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="btn" data-testid={`assignment-hub-open-${item.record_id}`}
                    onClick={() => setSelected(selected === item.record_id ? null : item.record_id)}>
                    {item.work_type?.en ?? item.reason ?? t('pmoAssignment.title')}
                  </button>
                  <span className="text-sm">{t(`pmoAssignment.state_${item.state}`)}</span>
                  {item.project_code && <span className="text-sm text-mute">{item.project_code}</span>}
                  {item.site_code && (item.links.site
                    ? <Link className="text-sm" to={item.links.site}>{item.site_code}</Link>
                    : <span className="text-sm text-mute">{item.site_code}</span>)}
                  {item.engineer_name && <span className="text-sm text-mute">{item.engineer_name}</span>}
                  {item.origin_task_code && <span className="text-sm text-mute">{item.origin_task_code}</span>}
                  {item.from_date && <span className="text-sm text-mute">{item.from_date}{item.to_date ? ` - ${item.to_date}` : ''}</span>}
                  {item.overdue && <span className="text-sm font-bold text-lateInk">{t('pmoAssignment.overdue')}</span>}
                  {item.escalated && <span className="text-sm font-bold text-lateInk">{t('pmoAssignment.escalated')}</span>}
                  <span className="text-xs text-mute">
                    {t('pmoAssignment.next_owner', { action: item.next_owner.action })}
                  </span>
                  <span className="text-xs text-mute">
                    {t('pmoAssignment.plan_three', {
                      vehicle: t(item.plan.vehicle.complete ? 'pmoAssignment.done' : 'pmoAssignment.waiting'),
                      advance: t(item.plan.advance.complete ? 'pmoAssignment.done' : 'pmoAssignment.waiting'),
                      assignment: t(item.plan.assignment.complete ? 'pmoAssignment.done' : 'pmoAssignment.waiting'),
                    })}
                  </span>
                </div>
                {selected === item.record_id && <PmoAssignmentPanel recordId={item.record_id} />}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
