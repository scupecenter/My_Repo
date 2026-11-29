import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

const open = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Settings page shell (SL-2)', () => {
  it('shows breadcrumbs and the tab description above a section, with links back up', async () => {
    await signIn('pm');
    open('/admin/settings/security/limits');
    const crumbs = await screen.findByTestId('settings-crumbs');
    expect(crumbs.querySelectorAll('li')).toHaveLength(3);
    expect(crumbs.querySelector('[aria-current="page"]')).not.toBeNull();
    expect(crumbs.querySelector('a[href="/admin/settings/security"]')).not.toBeNull();
    expect(screen.getByTestId('settings-description')).toBeInTheDocument();
  });

  it('a page that opts in gets the sticky bar: Save is off until something changes, Discard puts the values back', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/workflow/board');
    const first = await screen.findByTestId('page-kanban-wip');
    const input = first.querySelector('input[type="number"]') as HTMLInputElement;
    expect(await screen.findByTestId('wip-save')).toBeDisabled();
    expect(screen.getByTestId('settings-bar')).toBeInTheDocument();
    await u.clear(input);
    await u.type(input, '7');
    expect(screen.getByTestId('wip-save')).toBeEnabled();
    await u.click(screen.getByTestId('settings-bar-discard'));
    expect(input.value).not.toBe('7');
    expect(screen.getByTestId('wip-save')).toBeDisabled();
  });
});
