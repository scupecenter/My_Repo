import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** 0.15.4088 (migration 4088): a task completed or overdue opens work; every rule starts off; the dry run writes nothing. */
describe('Task triggers (0.15.4088)', () => {
  it('adds a notify rule that starts switched off, then shows the dry run', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/task-triggers' });
    await screen.findByTestId('task-trigger-rules');
    await screen.findByTestId('ttr-empty');
    await u.selectOptions(await screen.findByTestId('ttr-event'), 'task_overdue');
    await u.selectOptions(screen.getByTestId('ttr-action'), 'notify');
    expect(screen.getByTestId('ttr-add')).toBeDisabled();
    await u.type(screen.getByTestId('ttr-message'), 'Chase the overdue task');
    await u.type(screen.getByTestId('ttr-reason'), 'open work on overdue tasks');
    await u.click(screen.getByTestId('ttr-add'));
    const row = await screen.findByTestId(/^ttr-row-/);
    const box = row.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box.checked).toBe(false);
    await u.click(row.querySelector('[data-testid^="ttr-preview-"]') as HTMLElement);
    expect(await screen.findByTestId(/^ttr-preview-result-/)).toBeInTheDocument();
  }, 30_000);
});
