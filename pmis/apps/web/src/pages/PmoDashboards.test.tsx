import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { PmoDashboardsPage } from './PmoDashboards';

/** C1-8 (10285-10286): PMO dashboard additions. The API module is mocked; the database functions are tested by the API test. */
const created = vi.fn();
const prefed = vi.fn();
vi.mock('@/api/pmoDashboards', () => ({
  usePmoTemplates: () => ({ data: { version: 1, templates: [
    { key: 'program', title_en: 'Program', base_board: 'portfolio', enabled: true, scopes: ['*'], tiles: [{ key: 'program-projects', board: 'portfolio', kind: 'list' }] },
    { key: 'contracts', title_en: 'Contracts', base_board: 'portfolio', enabled: true, scopes: ['*'], tiles: [] },
    { key: 'finance', title_en: 'Finance', base_board: 'portfolio', enabled: true, scopes: ['*'], tiles: [] },
  ], updated_at: null, updated_by: null, can_edit: true }, isLoading: false }),
  usePmoTemplatePreview: () => ({ data: null, isLoading: false }),
  usePmoDashboards: () => ({ data: [], isLoading: false }),
  useCreatePmoDashboard: () => ({ mutate: (body: unknown, opts: { onSuccess?: (d: unknown) => void }) => { created(body); opts.onSuccess?.({ key: 'q3-program', template_key: 'program', scope: '*', definition: { name: 'Q3 program' }, owner_id: 'u1', id: 'd1', created_at: '', updated_at: '' }); }, isPending: false }),
  usePmoBoardRead: () => ({ data: { key: 'portfolio', kind: 'base', definition: { board: 'portfolio' }, filter: {}, filter_applied: false, visible: true }, isLoading: false }),
  useMyDashboard: () => ({ data: { board_key: 'portfolio', source: 'role', role: 'executive' }, isLoading: false }),
  usePmoDefaults: () => ({ data: { executive: 'portfolio', pmo: 'intelligence', delivery: 'project', version: 1, updated_at: null, updated_by: null, can_edit: true }, isLoading: false }),
  usePmoCrossFilter: () => ({ data: { enabled: true, boards: ['portfolio', 'intelligence', 'project'], version: 1, updated_at: null, updated_by: null, can_edit: true }, isLoading: false }),
  usePmoPrefs: () => ({ data: { favourite_dashboard: null, pmo_role: 'executive', last_filter: {}, updated_at: null }, isLoading: false }),
  useSavePmoPrefs: () => ({ mutate: (body: unknown, opts: { onSuccess?: () => void }) => { prefed(body); opts.onSuccess?.(); }, isPending: false }),
  usePmoHubDashboard: () => ({ data: { generated_at: '2026-12-19T08:00:00Z',
    finance: { committed: 1000, received: 400, remaining_to_receive: 600, allocated_total: 150, available_balance: 250, disbursed_total: 50, advances_open: 3, advances_overdue: 1, advances_open_amount: 50, expenses_total: 20, advances_due_7d: 1, advances_overdue_period: 0, released_today: 1, by_work_reason: [{ reason: 'survey', count: 2 }], sources_active: 2, outstanding_by_site: [], balance: 380, allocated: 1000, spent: 20, remaining: 980, by_project: [{ project_id: 'p1', project_code: 'PRJ-1', allocated: 1000, spent: 20, remaining: 980, open_advances: 3 }] },
    cars: { vehicles_total: 10, vehicles_available: 6, vehicles_maintenance: 1, bookings_reserved: 2, bookings_on_trip: 1, bookings_waiting: 1, bookings_overdue_return: 0, booked_days_month: 12, due_return_3d: 1, freed_today: 2, freeing_today: 1, by_work_reason: [{ reason: 'survey', count: 2 }], fleet_expenses: 5, by_region: [], utilisation_percent: 40, by_project: [{ project_id: 'p1', project_code: 'PRJ-1', bookings: 3, on_trip: 1, overdue: 0 }] },
    requests: { at_financial_advisor: 2, at_car_dispatcher: 1, letters_awaiting_pmo: 1, open_field_trips: 3, closed_today: 1, work_in_progress: 4, deadlines_7d: 2, escalations: 1, plan_released_today: 3, by_work_reason: [{ reason: 'survey', count: 4 }, { reason: 'installation', count: 3 }], three_requests: { car: { by_state: { reserved: 2, returned: 5 }, open: 3, closed: 5 }, money: { by_state: { disbursed: 2, settled: 4 }, open: 3, closed: 4 }, letter: { by_state: { reserved: 1 }, open: 1, closed: 0 } } } }, isLoading: false, isError: false }),
  hubCardHref: (register: string, recordType: string, field: string, values: string[]) =>
    `/registers/${register}?record_type=${recordType}&adv=${encodeURIComponent(JSON.stringify({ op: 'and', items: [{ field: `f:${field}`, operator: values.length > 1 ? 'in' : 'is', value: values.length > 1 ? values : values[0] }] }))}`,
  usePmoHubSettings: () => ({ data: { version: 1, settle_warn_days: 30, positions: ['PMO_MANAGER'], updated_at: null, updated_by: null, can_edit: false,
    tabs: { finance: { enabled: true, positions: ['PMO_MANAGER'] }, cars: { enabled: true, positions: ['FLEET_DISPATCHER'] }, requests: { enabled: true, positions: ['PMO_MANAGER'] } } }, isLoading: false }),
  useSavePmoHubSettings: () => ({ mutate: vi.fn(), isPending: false }),
}));

const page = () => renderApp(<Routes><Route path="/pmo/dashboards" element={<PmoDashboardsPage />} /></Routes>, { route: '/pmo/dashboards' });

describe('PMO dashboard additions', () => {
  it('shows the default board by role and the three templates, and creates a dashboard from a template', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('pmo-dashboards-templates');
    expect(screen.getByTestId('pmo-dashboards-mine')).toHaveTextContent('portfolio');
    expect(screen.getByTestId('pmo-dashboards-templates')).toHaveTextContent('Program');
    fireEvent.change(screen.getByTestId('pmo-dashboards-key'), { target: { value: 'q3-program' } });
    fireEvent.change(screen.getByTestId('pmo-dashboards-name'), { target: { value: 'Q3 program' } });
    fireEvent.click(screen.getByTestId('pmo-dashboards-create'));
    expect(created).toHaveBeenCalledWith({ template_key: 'program', key: 'q3-program', name: 'Q3 program', scope: '*' });
  });

  it('shows one tab per hub with live readings linked to their lists', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('pmo-hub-tab-finance');
    fireEvent.click(screen.getByTestId('pmo-hub-tab-finance'));
    expect(await screen.findByTestId('pmo-hub-finance')).toBeTruthy();
    expect(screen.getByTestId('pmo-hub-committed')).toHaveTextContent('1,000');
    expect(screen.getByTestId('pmo-hub-advances-open')).toHaveTextContent('3');
    expect(screen.getByTestId('pmo-hub-balance')).toHaveTextContent('380');
    expect(screen.getByTestId('pmo-hub-fin-by-project')).toHaveTextContent('PRJ-1');
    expect(screen.getByTestId('pmo-hub-advances-open').getAttribute('href')).toContain('advance_state');
    fireEvent.click(screen.getByTestId('pmo-hub-tab-cars'));
    expect(await screen.findByTestId('pmo-hub-cars')).toBeTruthy();
    expect(screen.getByTestId('pmo-hub-vehicles-available')).toHaveTextContent('6');
    expect(screen.getByTestId('pmo-hub-utilisation')).toHaveTextContent('40');
    expect(screen.getByTestId('pmo-hub-car-by-project')).toHaveTextContent('PRJ-1');
    expect(screen.getByTestId('pmo-hub-bookings-reserved').getAttribute('href')).toContain('booking_state');
    fireEvent.click(screen.getByTestId('pmo-hub-tab-requests'));
    expect(await screen.findByTestId('pmo-hub-requests')).toBeTruthy();
    expect(screen.getByTestId('pmo-hub-at-advisor')).toHaveTextContent('2');
    expect(screen.getByTestId('pmo-hub-letters')).toHaveTextContent('1');
    expect(screen.getByTestId('pmo-hub-wip')).toHaveTextContent('4');
    expect(screen.getByTestId('pmo-hub-three-requests')).toHaveTextContent('reserved: 2');
    expect(screen.getByTestId('pmo-hub-escalations')).toHaveTextContent('1');
    expect(screen.getByTestId('pmo-hub-work-reasons')).toHaveTextContent('survey');
  });

  it('applies the shared filter and saves it as the last filter', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('pmo-dashboards-templates');
    fireEvent.change(screen.getByTestId('pmo-dashboards-filter-project'), { target: { value: 'proj-7' } });
    fireEvent.click(screen.getByTestId('pmo-dashboards-filter-apply'));
    expect(prefed).toHaveBeenCalledWith({ last_filter: { project: 'proj-7' } });
  });
});
