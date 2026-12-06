import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/**
 * Settings > Workflow > Fields (GAP2-10): the admin manages the custom fields of tasks, milestones and gates (contract 0.15.264/0.15.267).
 * The mock store is seeded with task, milestone and gate fields; every write asks a reason and the step-up the server wants.
 */
const screenAt = (route = '/admin/settings/workflow/fields', locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route, locale });

describe('Settings > Workflow > Fields', () => {
  it('lists the task fields with type, flags and status; links to the site and register doors', async () => {
    await signIn('pm');
    screenAt();
    expect(await screen.findByTestId('fs-row-crew_size')).toBeInTheDocument();
    expect(screen.getByTestId('fs-row-sar_result')).toHaveTextContent('@A1');
    expect(screen.getByTestId('fs-flag-tpl-sar_result')).toBeInTheDocument();
    expect(screen.queryByTestId('fs-row-old_note')).toBeNull();   // inactive: behind the toggle
    const u0 = userEvent.setup();
    await u0.click(screen.getByTestId('fs-show-inactive'));
    expect(await screen.findByTestId('fs-inactive-old_note')).toBeInTheDocument();
    expect(screen.getByTestId('fs-site-link')).toHaveAttribute('href', '/admin/settings/workflow/columns');
    expect(screen.getByTestId('fs-registers-link')).toHaveAttribute('href', '/admin/settings/registers/columns');
    expect(screen.getByTestId('settings-section-workflow-fields')).toHaveClass('btn-accent');
  });

  it('switches entity: the gate fields show; Arabic labels in AR', async () => {
    await signIn('pm');
    screenAt();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('fs-entity-gate'));
    expect(await screen.findByTestId('fs-row-permit_no')).toBeInTheDocument();
    expect(screen.queryByTestId('fs-row-crew_size')).toBeNull();
  });

  it('creates a field with a list and saves it with a reason', async () => {
    await signIn('pm');
    screenAt();
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('fs-add'));
    await u.type(screen.getByTestId('fs-code'), 'paint_color');
    await u.type(screen.getByTestId('fs-label-en'), 'Paint color');
    await u.selectOptions(screen.getByTestId('fs-type'), 'list');
    await u.click(screen.getByTestId('fs-lv-add'));
    await u.type(screen.getByTestId('fs-lv-0-value'), 'red');
    await u.type(screen.getByTestId('fs-lv-0-en'), 'Red');
    await u.click(screen.getByTestId('fs-flag-templates'));
    await u.type(screen.getByTestId('fs-dialog-reason'), 'New paint field');
    await u.click(screen.getByTestId('fs-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('fs-dialog')).toBeNull());
    expect(await screen.findByTestId('fs-row-paint_color')).toBeInTheDocument();
    expect(screen.getByTestId('fs-flag-tpl-paint_color')).toBeInTheDocument();
  });

  it('refuses a bad code before saving', async () => {
    await signIn('pm');
    screenAt();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('fs-add'));
    await u.type(screen.getByTestId('fs-code'), 'Bad Code');
    expect(screen.getByTestId('fs-code-error')).toBeInTheDocument();
    expect(screen.getByTestId('fs-dialog-submit')).toBeDisabled();
  });

  it('edits a label of an existing field', async () => {
    await signIn('pm');
    screenAt();
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('fs-edit-crew_size'));
    const en = screen.getByTestId('fs-label-en');
    await u.clear(en);
    await u.type(en, 'Crew size (people)');
    await u.type(screen.getByTestId('fs-dialog-reason'), 'Clearer label');
    await u.click(screen.getByTestId('fs-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('fs-dialog')).toBeNull());
    expect(await screen.findByTestId('fs-row-crew_size')).toHaveTextContent('Crew size (people)');
  });

  it('deactivates and reactivates a field, each with a reason', async () => {
    await signIn('pm');
    screenAt();
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('fs-deactivate-crew_size'));
    await u.type(await screen.findByTestId('fs-toggle-dialog-reason'), 'Not used this season');
    await u.click(screen.getByTestId('fs-toggle-dialog-submit'));
    // deactivated: it leaves the default list (active only) and shows behind the toggle
    await waitFor(() => expect(screen.queryByTestId('fs-row-crew_size')).toBeNull());
    await u.click(screen.getByTestId('fs-show-inactive'));
    expect(await screen.findByTestId('fs-inactive-crew_size')).toBeInTheDocument();
    await u.click(screen.getByTestId('fs-reactivate-crew_size'));
    await u.type(await screen.findByTestId('fs-toggle-dialog-reason'), 'Needed again');
    await u.click(screen.getByTestId('fs-toggle-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('fs-inactive-crew_size')).toBeNull());
    expect(await screen.findByTestId('fs-row-crew_size')).toBeInTheDocument();
  });

  it('shows the Arabic labels when the locale is AR', async () => {
    await signIn('pm');
    screenAt('/admin/settings/workflow/fields', 'ar');
    expect((await screen.findByTestId('fs-row-crew_size')).textContent).toContain('عدد الطاقم');
  });
});
