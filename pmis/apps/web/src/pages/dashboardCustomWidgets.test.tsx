import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { nextCustomCode } from '@/api/customWidgets';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';
import { SettingsRoutes } from './settings/Settings';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

describe('Dashboard: custom metric widgets (0.15.594)', () => {
  it('numbers the next widget after the highest code', () => {
    expect(nextCustomCode([])).toBe('custom_1');
    expect(nextCustomCode([{ code: 'custom_1' }, { code: 'custom_7' }])).toBe('custom_8');
  });

  it('adds a custom metric in Settings > Dashboard, lists it as a card and shows it on the dashboard', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const view = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
    expect(await screen.findByTestId('custom-widgets-empty', {}, { timeout: 8000 })).toBeInTheDocument();
    await u.selectOptions(screen.getByTestId('dsettings-add-pmo'), '__custom');
    const dlg = await screen.findByTestId('custom-widget-dialog');
    await u.type(within(dlg).getByTestId('custom-widget-name-en'), 'Open items');
    const reg = within(dlg).getByTestId('custom-widget-register') as HTMLSelectElement;
    await waitFor(() => expect(reg.options.length).toBeGreaterThan(1));
    await u.selectOptions(reg, reg.options[1]!.value);
    await u.type(within(dlg).getByTestId('custom-widget-dialog-reason'), 'Owner wants a count of open items');
    await u.click(within(dlg).getByTestId('custom-widget-dialog-submit'));
    expect(await screen.findByTestId('custom-widget-custom_1')).toHaveTextContent('Open items');
    expect(await screen.findByTestId('dsettings-row-pmo-custom_1')).toBeInTheDocument();
    view.unmount();
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    expect(await screen.findByTestId('dash-custom-custom_1', {}, { timeout: 8000 })).toHaveTextContent('Open items');
    expect(await screen.findByTestId('dash-custom-custom_1-value')).toHaveTextContent('17');
  }, 45_000);
});

describe('R2-5: the widget library', () => {
  it('picking a library kind sets the measure and the chart in Settings > Dashboard', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
    await screen.findByTestId('custom-widgets', {}, { timeout: 8000 });
    await u.selectOptions(screen.getByTestId('dsettings-add-pmo'), '__custom');
    const dlg = await screen.findByTestId('custom-widget-dialog');
    await u.selectOptions(within(dlg).getByTestId('custom-widget-kind'), 'by_state_donut');
    expect(within(dlg).getByTestId('custom-widget-measure')).toHaveValue('count');
    expect(within(dlg).getByTestId('custom-widget-chart')).toHaveValue('donut');
    await u.selectOptions(within(dlg).getByTestId('custom-widget-measure'), 'share');
    expect(within(dlg).getByTestId('custom-widget-kind')).toHaveValue('');
    await u.selectOptions(within(dlg).getByTestId('custom-widget-kind'), 'avg_days');
    expect(within(dlg).getByTestId('custom-widget-measure')).toHaveValue('avg_days');
    expect(within(dlg).getByTestId('custom-widget-chart')).toHaveValue('none');
  }, 45_000);

  it('the list kind shows the latest matching records on the dashboard', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const view = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
    await screen.findByTestId('custom-widgets', {}, { timeout: 8000 });
    await u.selectOptions(screen.getByTestId('dsettings-add-pmo'), '__custom');
    const dlg = await screen.findByTestId('custom-widget-dialog');
    await u.type(within(dlg).getByTestId('custom-widget-name-en'), 'Latest items');
    await u.selectOptions(within(dlg).getByTestId('custom-widget-kind'), 'latest_list');
    const reg = within(dlg).getByTestId('custom-widget-register') as HTMLSelectElement;
    await waitFor(() => expect(reg.options.length).toBeGreaterThan(1));
    await u.selectOptions(reg, reg.options[1]!.value);
    await u.type(within(dlg).getByTestId('custom-widget-dialog-reason'), 'List of the latest records');
    await u.click(within(dlg).getByTestId('custom-widget-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('custom-widget-dialog')).toBeNull());
    const lis = await screen.findAllByTestId(/^custom-widget-custom_\d+$/);
    const li = lis[lis.length - 1]!;
    const code = li.getAttribute('data-testid')!.replace('custom-widget-', '');
    view.unmount();
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    expect(await screen.findByTestId(`dash-custom-${code}-rows`, {}, { timeout: 8000 })).toHaveTextContent('S-001');
  }, 45_000);

  it('the SLA kind has its own days setting and shows its value on the dashboard', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const view = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
    await screen.findByTestId('custom-widgets', {}, { timeout: 8000 });
    await u.selectOptions(screen.getByTestId('dsettings-add-pmo'), '__custom');
    const dlg = await screen.findByTestId('custom-widget-dialog');
    await u.type(within(dlg).getByTestId('custom-widget-name-en'), 'Past the SLA');
    await u.selectOptions(within(dlg).getByTestId('custom-widget-kind'), 'sla_overdue');
    expect(within(dlg).getByTestId('custom-widget-sla-days')).toHaveValue(30);
    const reg = within(dlg).getByTestId('custom-widget-register') as HTMLSelectElement;
    await waitFor(() => expect(reg.options.length).toBeGreaterThan(1));
    await u.selectOptions(reg, reg.options[1]!.value);
    await u.clear(within(dlg).getByTestId('custom-widget-sla-days'));
    await u.type(within(dlg).getByTestId('custom-widget-sla-days'), '14');
    await u.type(within(dlg).getByTestId('custom-widget-dialog-reason'), 'SLA of open records');
    await u.click(within(dlg).getByTestId('custom-widget-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('custom-widget-dialog')).toBeNull());
    const lis = await screen.findAllByTestId(/^custom-widget-custom_\d+$/);
    const code = lis[lis.length - 1]!.getAttribute('data-testid')!.replace('custom-widget-', '');
    view.unmount();
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    expect(await screen.findByTestId(`dash-custom-${code}-value`, {}, { timeout: 8000 })).toHaveTextContent('25%');
  }, 45_000);
});
