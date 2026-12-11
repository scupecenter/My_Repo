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

  it('applies the shared filter and saves it as the last filter', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('pmo-dashboards-templates');
    fireEvent.change(screen.getByTestId('pmo-dashboards-filter-project'), { target: { value: 'proj-7' } });
    fireEvent.click(screen.getByTestId('pmo-dashboards-filter-apply'));
    expect(prefed).toHaveBeenCalledWith({ last_filter: { project: 'proj-7' } });
  });
});
