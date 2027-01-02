import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { ProjectPicker } from './ProjectPicker';
import { SettingsRoutes } from './settings/Settings';
import { ProjectSwitcher } from '@/components/ProjectSwitcher';

/** Multi Project (contract 0.15.7226): off by default; the picker, the switcher and the settings page. */
const turnOn = async (extra: Record<string, unknown> = {}) => {
  const s = await api.get<{ version: number }>('/settings/multi-project');
  await api.put('/settings/multi-project', {
    version: s.version,
    body: { reason: 'Turn Multi Project on', enabled: true, picker_after_login: true, switcher_visible: true, default_project_code: 'program', allow_cross_project_links: false, portfolio_readonly: false, ...extra },
  });
};

describe('multi project', () => {
  it('shows no switcher while the feature is off', async () => {
    await signIn('pm');
    renderApp(<ProjectSwitcher />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('project-switcher')).toBeNull();
  });

  it('saves the settings with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/projects' });
    const on = await screen.findByTestId('multi-project-enabled');
    expect(on).not.toBeChecked();
    expect(screen.getByTestId('multi-project-switcher_visible')).toBeDisabled();
    await userEvent.click(on);
    expect(screen.getByTestId('multi-project-isolation')).not.toBeChecked();
    await userEvent.click(screen.getByTestId('multi-project-isolation'));
    await userEvent.click(screen.getByTestId('multi-project-save'));
    await userEvent.type(await screen.findByTestId('multi-project-dialog-reason'), 'Enable for the programme');
    await userEvent.click(screen.getByTestId('multi-project-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('multi-project-settings-version')).toHaveTextContent('1'));
    expect(await api.get<{ isolation: boolean }>('/settings/multi-project')).toMatchObject({ isolation: true });
  });

  it('lists the member projects in the switcher once on', async () => {
    await signIn('pm');
    await turnOn();
    renderApp(<ProjectSwitcher />);
    const sel = await screen.findByTestId('project-switcher');
    expect(sel).toHaveValue('program');
    await pickSelect(userEvent, sel, 'north');
    await waitFor(() => expect(screen.getByTestId('project-switcher')).toHaveValue('north'));
  });

  it('draws the picker with every project and its site count', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/projects" element={<ProjectPicker />} /></Routes>, { route: '/projects' });
    expect(await screen.findByTestId('project-picker-program')).toHaveTextContent('12');
    expect(screen.getByTestId('project-picker-north')).toBeInTheDocument();
  });
});
