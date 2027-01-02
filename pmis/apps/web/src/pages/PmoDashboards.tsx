import { LayoutDashboard } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { hubCardHref, useCreatePmoDashboard, useMyDashboard, usePmoBoardRead, usePmoDashboards, usePmoPrefs, usePmoHubDashboard, usePmoHubSettings, usePmoTemplates, useSavePmoHubSettings, useSavePmoPrefs, type CrossFilter, type HubTabKey } from '@/api/pmoDashboards';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

const ROLES = ['executive', 'pmo', 'delivery'] as const;
const HUB_TABS = ['boards', 'finance', 'cars', 'requests'] as const;
type HubTab = (typeof HUB_TABS)[number];

/** One live card: the value is read from the hub endpoint at render time, never written by hand. */
function HubCard({ label, value, to, testid }: { label: string; value: unknown; to: string; testid: string }) {
  const shown = value === null || value === undefined ? '—' : typeof value === 'number' ? value.toLocaleString() : String(value);
  return (
    <Link to={to} className="card block p-3" data-testid={testid}>
      <dt className="text-sm text-mute">{label}</dt>
      <dd className="text-xl font-bold">{shown}</dd>
    </Link>
  );
}

/**
 * PMO dashboard additions (C1-8, migrations 10285-10286): extra templates (program, contracts, finance) to create a
 * dashboard from in one click; one shared cross-filter across the participating boards, synced to the URL and saved
 * per user, with a reset; and a default dashboard per role (executive -> portfolio, PMO -> intelligence,
 * delivery -> project) with the caller's favourite overriding the map. A filter only narrows: it never adds rows,
 * and a board the caller cannot open stays hidden.
 */
export function PmoDashboardsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const templates = usePmoTemplates();
  const mine = useMyDashboard();
  const prefs = usePmoPrefs();
  const boards = usePmoDashboards();
  const hubs = usePmoHubDashboard();
  const hubSettings = usePmoHubSettings();
  const saveHubSettings = useSavePmoHubSettings();
  const [hubReason, setHubReason] = useState('');
  const [hubErr, setHubErr] = useState<string | null>(null);
  const visibleHubTabs = HUB_TABS.filter((k) => k === 'boards' || !hubs.data || hubs.data[k as HubTabKey] !== null);
  const toggleHubTab = (k: HubTabKey, enabled: boolean) => {
    if (!hubSettings.data) return;
    setHubErr(null);
    saveHubSettings.mutate(
      { settle_warn_days: hubSettings.data.settle_warn_days, tabs: { ...hubSettings.data.tabs, [k]: { ...hubSettings.data.tabs[k], enabled } }, reason: hubReason.trim(), version: hubSettings.data.version },
      { onSuccess: () => toast(t('pmoDashboards.hub_settings_saved')), onError: (e) => setHubErr(errText(e, t)) });
  };
  const [tab, setTab] = useState<HubTab>('boards');
  const [params, setParams] = useSearchParams();
  const [boardKey, setBoardKey] = useState('');
  const [tplKey, setTplKey] = useState('program');
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [scope, setScope] = useState('*');
  const [project, setProject] = useState(params.get('project') ?? '');
  const [program, setProgram] = useState(params.get('program') ?? '');
  const [portfolio, setPortfolio] = useState(params.get('portfolio') ?? '');
  const [from, setFrom] = useState(params.get('from') ?? '');
  const [to, setTo] = useState(params.get('to') ?? '');
  const [err, setErr] = useState<string | null>(null);
  const filter: CrossFilter = { ...(project ? { project } : {}), ...(program ? { program } : {}), ...(portfolio ? { portfolio } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const read = usePmoBoardRead(boardKey || mine.data?.board_key || '', filter);
  const create = useCreatePmoDashboard();
  const savePrefs = useSavePmoPrefs();
  const doCreate = () => {
    setErr(null);
    create.mutate({ template_key: tplKey, key: key.trim(), name: name.trim(), scope: scope.trim() || '*' },
      { onSuccess: (d) => { toast(t('pmoDashboards.created')); setBoardKey(d.key); }, onError: (e) => setErr(errText(e, t)) });
  };
  const applyFilter = () => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) next.set(k, String(v));
    setParams(next, { replace: true });
    savePrefs.mutate({ last_filter: filter }, { onSuccess: () => toast(t('pmoDashboards.filter_saved')), onError: (e) => setErr(errText(e, t)) });
  };
  const resetFilter = () => {
    setProject(''); setProgram(''); setPortfolio(''); setFrom(''); setTo('');
    setParams(new URLSearchParams(), { replace: true });
    savePrefs.mutate({ last_filter: {} });
  };
  if (!templates.data || !mine.data || !prefs.data || !boards.data) return <div data-testid="page-pmo-dashboards"><PageHeader title={t('pmoDashboards.title')} subtitle={t('pmoDashboards.subtitle')} /><QueryFallback queries={[templates, mine, prefs, boards]} testid="pmo-dashboards-loading" /></div>;
  const activeKey = boardKey || mine.data.board_key;
  const active = read.data;
  return (
    <div data-testid="page-pmo-dashboards" className="space-y-4">
      <PageHeader title={t('pmoDashboards.title')} subtitle={t('pmoDashboards.subtitle')} />
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('pmoDashboards.hub_tabs')}>
        {visibleHubTabs.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} data-testid={`pmo-hub-tab-${k}`}
            className={tab === k ? 'btn btn-accent' : 'btn'} onClick={() => setTab(k)}>
            {t(`pmoDashboards.hub_${k}`)}
          </button>
        ))}
        {hubs.data && <span className="self-center text-xs text-mute" data-testid="pmo-hub-generated">{t('pmoDashboards.hub_live', { at: new Date(hubs.data.generated_at).toLocaleTimeString() })}</span>}
      </div>
      {tab !== 'boards' && (
        hubs.isError ? <p role="alert" className="card p-4 text-lateInk" data-testid="pmo-hub-error">{errText(hubs.error, t)}</p>
        : !hubs.data ? <QueryFallback queries={[hubs]} testid="pmo-hub-loading" />
        : tab === 'finance' && hubs.data.finance ? (
          <section className="space-y-3" data-testid="pmo-hub-finance">
            <p className="text-sm text-mute">{t('pmoDashboards.hub_display_only')} <Link className="btn" to="/finance-hub" data-testid="pmo-hub-open-finance">{t('pmoDashboards.hub_open_finance')}</Link></p>
            <dl className="grid max-w-4xl grid-cols-2 gap-2 sm:grid-cols-3">
              <HubCard label={t('pmoDashboards.hub_committed')} value={hubs.data.finance.committed} to="/finance-hub" testid="pmo-hub-committed" />
              <HubCard label={t('pmoDashboards.hub_received')} value={hubs.data.finance.received} to="/finance-hub" testid="pmo-hub-received" />
              <HubCard label={t('pmoDashboards.hub_remaining')} value={hubs.data.finance.remaining_to_receive} to="/finance-hub" testid="pmo-hub-remaining" />
              <HubCard label={t('pmoDashboards.hub_allocated')} value={hubs.data.finance.allocated_total} to="/finance-hub" testid="pmo-hub-allocated" />
              <HubCard label={t('pmoDashboards.hub_available_balance')} value={hubs.data.finance.available_balance} to="/finance-hub" testid="pmo-hub-available-balance" />
              <HubCard label={t('pmoDashboards.hub_disbursed')} value={hubs.data.finance.disbursed_total} to="/finance-hub" testid="pmo-hub-disbursed" />
              <HubCard label={t('pmoDashboards.hub_advances_open')} value={hubs.data.finance.advances_open} to={hubCardHref('financial_advances', 'advance', 'advance_state', ['requested', 'approved_for_disbursement', 'disbursed', 'settlement_in_progress'])} testid="pmo-hub-advances-open" />
              <HubCard label={t('pmoDashboards.hub_advances_overdue')} value={hubs.data.finance.advances_overdue} to={hubCardHref('financial_advances', 'advance', 'advance_state', ['disbursed', 'settlement_in_progress'])} testid="pmo-hub-advances-overdue" />
              <HubCard label={t('pmoDashboards.hub_advances_amount')} value={hubs.data.finance.advances_open_amount} to="/finance-hub" testid="pmo-hub-advances-amount" />
              <HubCard label={t('pmoDashboards.hub_expenses')} value={hubs.data.finance.expenses_total} to={hubCardHref('financial_advances', 'expense', 'expense_kind', ['Fuel', 'Daily allowance', 'Accommodation', 'Meals', 'Materials', 'Other'])} testid="pmo-hub-expenses" />
              <HubCard label={t('pmoDashboards.hub_balance')} value={hubs.data.finance.balance} to="/finance-hub" testid="pmo-hub-balance" />
              <HubCard label={t('pmoDashboards.hub_spent')} value={hubs.data.finance.spent} to={hubCardHref('financial_advances', 'expense', 'expense_kind', ['Fuel', 'Daily allowance', 'Accommodation', 'Meals', 'Materials', 'Other'])} testid="pmo-hub-spent" />
              <HubCard label={t('pmoDashboards.hub_remaining_allocated')} value={hubs.data.finance.remaining} to="/finance-hub" testid="pmo-hub-remaining-allocated" />
              <HubCard label={t('pmoDashboards.hub_due_7d')} value={hubs.data.finance.advances_due_7d} to="/finance-hub" testid="pmo-hub-due-7d" />
              <HubCard label={t('pmoDashboards.hub_overdue_period')} value={hubs.data.finance.advances_overdue_period} to="/finance-hub" testid="pmo-hub-overdue-period" />
              <HubCard label={t('pmoDashboards.hub_released_today')} value={hubs.data.finance.released_today} to="/finance-hub" testid="pmo-hub-released-today" />
              <HubCard label={t('pmoDashboards.hub_sources')} value={hubs.data.finance.sources_active} to="/finance-hub" testid="pmo-hub-sources" />
            </dl>
            {Array.isArray(hubs.data.finance.by_project) && (hubs.data.finance.by_project as Record<string, unknown>[]).length > 0 && (
              <ul className="space-y-1 text-sm" data-testid="pmo-hub-fin-by-project">
                {(hubs.data.finance.by_project as Record<string, unknown>[]).map((r, i) => (
                  <li key={i}>{String(r.project_code ?? t('pmoDashboards.hub_no_project'))}: {t('pmoDashboards.hub_allocated')} {String(r.allocated)} · {t('pmoDashboards.hub_spent')} {String(r.spent)} · {t('pmoDashboards.hub_remaining_allocated')} {String(r.remaining)} · {t('pmoDashboards.hub_advances_open')} {String(r.open_advances)}</li>
                ))}
              </ul>
            )}
            {Array.isArray(hubs.data.finance.outstanding_by_site) && (hubs.data.finance.outstanding_by_site as Record<string, unknown>[]).length > 0 && (
              <ul className="space-y-1 text-sm" data-testid="pmo-hub-outstanding-by-site">
                {(hubs.data.finance.outstanding_by_site as Record<string, unknown>[]).map((r, i) => (
                  <li key={i}>{String(r.site_code ?? r.site_name ?? '')} — {String(r.open_count)} · {r.open_amount === null || r.open_amount === undefined ? '—' : String(r.open_amount)}</li>
                ))}
              </ul>
            )}
          </section>
        ) : tab === 'cars' && hubs.data.cars ? (
          <section className="space-y-3" data-testid="pmo-hub-cars">
            <p className="text-sm text-mute">{t('pmoDashboards.hub_display_only')} <Link className="btn" to="/registers/car_dispatcher" data-testid="pmo-hub-open-cars">{t('pmoDashboards.hub_open_cars')}</Link></p>
            <dl className="grid max-w-4xl grid-cols-2 gap-2 sm:grid-cols-3">
              <HubCard label={t('pmoDashboards.hub_vehicles_total')} value={hubs.data.cars.vehicles_total} to="/registers/car_dispatcher" testid="pmo-hub-vehicles-total" />
              <HubCard label={t('pmoDashboards.hub_vehicles_available')} value={hubs.data.cars.vehicles_available} to="/registers/car_dispatcher" testid="pmo-hub-vehicles-available" />
              <HubCard label={t('pmoDashboards.hub_vehicles_maintenance')} value={hubs.data.cars.vehicles_maintenance} to="/registers/car_dispatcher" testid="pmo-hub-vehicles-maintenance" />
              <HubCard label={t('pmoDashboards.hub_bookings_reserved')} value={hubs.data.cars.bookings_reserved} to={hubCardHref('car_dispatcher', 'booking', 'booking_state', ['reserved'])} testid="pmo-hub-bookings-reserved" />
              <HubCard label={t('pmoDashboards.hub_bookings_on_trip')} value={hubs.data.cars.bookings_on_trip} to={hubCardHref('car_dispatcher', 'booking', 'booking_state', ['on_trip'])} testid="pmo-hub-bookings-on-trip" />
              <HubCard label={t('pmoDashboards.hub_bookings_waiting')} value={hubs.data.cars.bookings_waiting} to={hubCardHref('car_dispatcher', 'booking', 'booking_state', ['requested', 'waiting_vehicle'])} testid="pmo-hub-bookings-waiting" />
              <HubCard label={t('pmoDashboards.hub_bookings_overdue')} value={hubs.data.cars.bookings_overdue_return} to={hubCardHref('car_dispatcher', 'booking', 'booking_state', ['reserved', 'on_trip'])} testid="pmo-hub-bookings-overdue" />
              <HubCard label={t('pmoDashboards.hub_booked_days')} value={hubs.data.cars.booked_days_month} to="/registers/car_dispatcher" testid="pmo-hub-booked-days" />
              <HubCard label={t('pmoDashboards.hub_fleet_expenses')} value={hubs.data.cars.fleet_expenses} to={hubCardHref('financial_advances', 'expense', 'expense_kind', ['Fuel'])} testid="pmo-hub-fleet-expenses" />
              <HubCard label={t('pmoDashboards.hub_utilisation')} value={hubs.data.cars.utilisation_percent} to="/registers/car_dispatcher?record_type=booking" testid="pmo-hub-utilisation" />
              <HubCard label={t('pmoDashboards.hub_due_return_3d')} value={hubs.data.cars.due_return_3d} to="/registers/car_dispatcher" testid="pmo-hub-due-return" />
              <HubCard label={t('pmoDashboards.hub_freed_today')} value={hubs.data.cars.freed_today} to="/registers/car_dispatcher" testid="pmo-hub-freed-today" />
              <HubCard label={t('pmoDashboards.hub_freeing_today')} value={hubs.data.cars.freeing_today} to="/registers/car_dispatcher" testid="pmo-hub-freeing-today" />
            </dl>
            {Array.isArray(hubs.data.cars.by_project) && (hubs.data.cars.by_project as Record<string, unknown>[]).length > 0 && (
              <ul className="space-y-1 text-sm" data-testid="pmo-hub-car-by-project">
                {(hubs.data.cars.by_project as Record<string, unknown>[]).map((r, i) => (
                  <li key={i}>{String(r.project_code ?? t('pmoDashboards.hub_no_project'))}: {t('pmoDashboards.hub_bookings')} {String(r.bookings)} · {t('pmoDashboards.hub_bookings_on_trip')} {String(r.on_trip)} · {t('pmoDashboards.hub_bookings_overdue')} {String(r.overdue)}</li>
                ))}
              </ul>
            )}
            {Array.isArray(hubs.data.cars.by_region) && (hubs.data.cars.by_region as Record<string, unknown>[]).length > 0 && (
              <ul className="space-y-1 text-sm" data-testid="pmo-hub-by-region">
                {(hubs.data.cars.by_region as Record<string, unknown>[]).map((r, i) => (
                  <li key={i}>{String(r.region)} — {String(r.vehicles)}</li>
                ))}
              </ul>
            )}
          </section>
        ) : tab === 'requests' && hubs.data.requests ? (
          <section className="space-y-3" data-testid="pmo-hub-requests">
            <p className="text-sm text-mute">{t('pmoDashboards.hub_display_only')} <Link className="btn" to="/assignment-hub" data-testid="pmo-hub-open-assignment">{t('pmoDashboards.hub_open_assignment')}</Link> <Link className="btn" to="/finance-hub" data-testid="pmo-hub-open-finance-2">{t('pmoDashboards.hub_open_finance')}</Link> <Link className="btn" to="/registers/car_dispatcher" data-testid="pmo-hub-open-cars-2">{t('pmoDashboards.hub_open_cars')}</Link></p>
            <dl className="grid max-w-4xl grid-cols-2 gap-2 sm:grid-cols-3">
              <HubCard label={t('pmoDashboards.hub_at_advisor')} value={hubs.data.requests.at_financial_advisor} to={hubCardHref('financial_advances', 'advance', 'advance_state', ['requested', 'approved_for_disbursement'])} testid="pmo-hub-at-advisor" />
              <HubCard label={t('pmoDashboards.hub_at_dispatcher')} value={hubs.data.requests.at_car_dispatcher} to={hubCardHref('car_dispatcher', 'booking', 'booking_state', ['requested', 'waiting_vehicle'])} testid="pmo-hub-at-dispatcher" />
              <HubCard label={t('pmoDashboards.hub_letters_awaiting')} value={hubs.data.requests.letters_awaiting_pmo} to="/registers/car_dispatcher?record_type=booking&state=draft" testid="pmo-hub-letters" />
              <HubCard label={t('pmoDashboards.hub_open_trips')} value={hubs.data.requests.open_field_trips} to="/my-work/daily-plan" testid="pmo-hub-open-trips" />
              <HubCard label={t('pmoDashboards.hub_closed_today')} value={hubs.data.requests.closed_today} to="/my-work/daily-plan" testid="pmo-hub-closed-today" />
              <HubCard label={t('pmoDashboards.hub_work_in_progress')} value={hubs.data.requests.work_in_progress} to="/my-work/daily-plan" testid="pmo-hub-wip" />
              <HubCard label={t('pmoDashboards.hub_deadlines_7d')} value={hubs.data.requests.deadlines_7d} to="/my-work/daily-plan" testid="pmo-hub-deadlines" />
              <HubCard label={t('pmoDashboards.hub_escalations')} value={hubs.data.requests.escalations} to="/my-work/daily-plan" testid="pmo-hub-escalations" />
              <HubCard label={t('pmoDashboards.hub_plan_released')} value={hubs.data.requests.plan_released_today} to="/my-work/daily-plan" testid="pmo-hub-plan-released" />
            </dl>
            {Array.isArray(hubs.data.requests.by_work_reason) && (hubs.data.requests.by_work_reason as Record<string, unknown>[]).length > 0 && (
              <ul className="space-y-1 text-sm" data-testid="pmo-hub-work-reasons">
                {(hubs.data.requests.by_work_reason as Record<string, unknown>[]).map((r, i) => (
                  <li key={i}>{t('pmoDashboards.hub_work_reason')}: {String(r.reason)} — {String(r.count)}</li>
                ))}
              </ul>
            )}
            {hubs.data.requests && hubs.data.requests.three_requests !== null && typeof hubs.data.requests.three_requests === 'object' && (
              <ul className="space-y-1 text-sm" data-testid="pmo-hub-three-requests">
                {(['car', 'money', 'letter'] as const).map((k) => {
                  const r = (hubs.data.requests!.three_requests as Record<string, Record<string, unknown>>)[k] ?? {};
                  const states = (r.by_state ?? {}) as Record<string, unknown>;
                  return (
                    <li key={k}>
                      {t(`pmoDashboards.hub_request_${k}`)}: {t('pmoDashboards.hub_open')} {String(r.open ?? 0)} · {t('pmoDashboards.hub_closed')} {String(r.closed ?? 0)}
                      {Object.keys(states).length > 0 && <> — {Object.entries(states).map(([s, n]) => `${s}: ${String(n)}`).join(' · ')}</>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : (
          <p className="card p-4 text-sm text-mute" data-testid="pmo-hub-hidden">{t('pmoDashboards.hub_hidden')}</p>
        )
      )}
      {hubSettings.data?.can_edit && (
        <section className="card space-y-2 p-4" data-testid="pmo-hub-settings">
          <h2 className="text-sm font-bold">{t('pmoDashboards.hub_settings')}</h2>
          <label className="block text-sm">{t('pmoDashboards.hub_reason')}
            <input className="input mt-1 w-full" value={hubReason} onChange={(e) => setHubReason(e.target.value)} data-testid="pmo-hub-settings-reason" />
          </label>
          <div className="flex flex-wrap gap-3 text-sm">
            {(['finance', 'cars', 'requests'] as HubTabKey[]).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input type="checkbox" checked={hubSettings.data!.tabs[k].enabled}
                  disabled={hubReason.trim().length < 3 || saveHubSettings.isPending}
                  onChange={(e) => toggleHubTab(k, e.target.checked)} data-testid={`pmo-hub-settings-${k}`} />
                {t(`pmoDashboards.hub_${k}`)} ({hubSettings.data!.tabs[k].positions.join(', ')})
              </label>
            ))}
          </div>
          {hubErr && <p className="text-sm text-bad" role="alert" data-testid="pmo-hub-settings-error">{hubErr}</p>}
        </section>
      )}
      {tab === 'boards' && (<>
      <section className="card space-y-2 p-4" aria-label={t('pmoDashboards.mine')}>
        <h2 className="flex items-center gap-2 text-sm font-bold"><LayoutDashboard size={16} aria-hidden /> {t('pmoDashboards.mine')}</h2>
        <p className="text-sm" data-testid="pmo-dashboards-mine">{t('pmoDashboards.my_board', { board: mine.data.board_key, source: t(`pmoDashboards.source_${mine.data.source}`) })}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label>{t('pmoDashboards.role')}
            <Select className="input ms-1" value={prefs.data.pmo_role} onChange={(e) => savePrefs.mutate({ pmo_role: e.target.value as (typeof ROLES)[number] })} data-testid="pmo-dashboards-role">
              {ROLES.map((r) => <option key={r} value={r}>{t(`pmoDashboards.role_${r}`)}</option>)}
            </Select>
          </label>
          <label>{t('pmoDashboards.favourite')}
            <Select className="input ms-1" value={prefs.data.favourite_dashboard ?? ''} onChange={(e) => savePrefs.mutate({ favourite_dashboard: e.target.value })} data-testid="pmo-dashboards-favourite">
              <option value="">{t('pmoDashboards.no_favourite')}</option>
              {['portfolio', 'intelligence', 'project', ...boards.data.map((b) => b.key)].map((k) => <option key={k} value={k}>{k}</option>)}
            </Select>
          </label>
        </div>
      </section>
      <section className="card space-y-3 p-4" aria-label={t('pmoDashboards.filter')}>
        <h2 className="text-sm font-bold">{t('pmoDashboards.filter')}</h2>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <label className="block text-sm">{t('pmoDashboards.project')}<input className="input mt-1 w-full" value={project} onChange={(e) => setProject(e.target.value)} data-testid="pmo-dashboards-filter-project" /></label>
          <label className="block text-sm">{t('pmoDashboards.program')}<input className="input mt-1 w-full" value={program} onChange={(e) => setProgram(e.target.value)} data-testid="pmo-dashboards-filter-program" /></label>
          <label className="block text-sm">{t('pmoDashboards.portfolio')}<input className="input mt-1 w-full" value={portfolio} onChange={(e) => setPortfolio(e.target.value)} data-testid="pmo-dashboards-filter-portfolio" /></label>
          <label className="block text-sm">{t('pmoDashboards.from')}<input type="date" className="input mt-1 w-full" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="pmo-dashboards-filter-from" /></label>
          <label className="block text-sm">{t('pmoDashboards.to')}<input type="date" className="input mt-1 w-full" value={to} onChange={(e) => setTo(e.target.value)} data-testid="pmo-dashboards-filter-to" /></label>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn" onClick={applyFilter} data-testid="pmo-dashboards-filter-apply">{t('pmoDashboards.apply')}</button>
          <button type="button" className="btn" onClick={resetFilter} data-testid="pmo-dashboards-filter-reset">{t('pmoDashboards.reset')}</button>
        </div>
        {active && (
          <p className="text-sm" data-testid="pmo-dashboards-board">
            {active.visible
              ? t('pmoDashboards.board_line', { board: active.key, applied: active.filter_applied ? t('pmoDashboards.filter_on') : t('pmoDashboards.filter_off') })
              : t('pmoDashboards.board_hidden', { board: active.key })}
          </p>
        )}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3 p-4" aria-label={t('pmoDashboards.templates')}>
          <h2 className="text-sm font-bold">{t('pmoDashboards.templates')}</h2>
          <ul className="space-y-1 text-sm" data-testid="pmo-dashboards-templates">
            {templates.data.templates.map((tpl) => (
              <li key={tpl.key}>{tpl.title_en} — {t(`pmoDashboards.template_${tpl.key}`)} ({tpl.tiles.length} {t('pmoDashboards.tiles')}) {tpl.enabled ? '' : `(${t('pmoDashboards.off')})`}</li>
            ))}
          </ul>
          <label className="block text-sm">{t('pmoDashboards.template')}
            <Select className="input mt-1 w-full" value={tplKey} onChange={(e) => setTplKey(e.target.value)} data-testid="pmo-dashboards-template">
              {templates.data.templates.map((tpl) => <option key={tpl.key} value={tpl.key}>{tpl.title_en}</option>)}
            </Select>
          </label>
          <label className="block text-sm">{t('pmoDashboards.key')}<input className="input mt-1 w-full" value={key} onChange={(e) => setKey(e.target.value)} data-testid="pmo-dashboards-key" /></label>
          <label className="block text-sm">{t('pmoDashboards.name')}<input className="input mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} data-testid="pmo-dashboards-name" /></label>
          <label className="block text-sm">{t('pmoDashboards.scope')}<input className="input mt-1 w-full" value={scope} onChange={(e) => setScope(e.target.value)} data-testid="pmo-dashboards-scope" /></label>
          <button type="button" className="btn" disabled={!key.trim() || !name.trim() || create.isPending} onClick={doCreate} data-testid="pmo-dashboards-create">{t('pmoDashboards.create')}</button>
          {err && <p className="text-sm text-bad" role="alert" data-testid="pmo-dashboards-error">{err}</p>}
        </section>
        <section className="card space-y-2 p-4" aria-label={t('pmoDashboards.mine_list')}>
          <h2 className="text-sm font-bold">{t('pmoDashboards.mine_list')}</h2>
          {boards.data.length === 0 ? <p className="text-sm text-mute" data-testid="pmo-dashboards-none">{t('pmoDashboards.no_boards')}</p> : (
            <ul className="space-y-1 text-sm" data-testid="pmo-dashboards-list">
              {boards.data.map((b) => (
                <li key={b.key}><button type="button" className="text-link" onClick={() => setBoardKey(b.key)} data-testid={`pmo-dashboards-open-${b.key}`}>{b.definition && typeof b.definition === 'object' && 'name' in b.definition ? String(b.definition.name) : b.key}</button> ({b.template_key}, {b.scope})</li>
              ))}
            </ul>
          )}
          <p className="text-xs text-mute">{t('pmoDashboards.open_hint', { board: activeKey })}</p>
        </section>
      </div>
      </>)}
    </div>
  );
}
