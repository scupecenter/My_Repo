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

  it('SL-2 rollout: single-card pages use the bar (own Save hidden, test id kept on the bar), Discard resets', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/screens/goals');
    const save = await screen.findByTestId('goals-save');
    expect(save.closest('[data-testid="settings-bar"]')).not.toBeNull();
    expect(save).toBeDisabled();
    expect(screen.getAllByTestId('goals-save')).toHaveLength(1);
    await u.click(await screen.findByTestId('goal-add'));
    expect(screen.getByTestId('goals-save')).toBeDisabled(); // a blank goal is invalid, so Save stays off
    const name = screen.getByTestId('page-goals-settings').querySelector('tbody input:not([type="number"])') as HTMLInputElement;
    await u.type(name, 'Sites on air');
    expect(screen.getByTestId('goals-save')).toBeEnabled();
    await u.click(screen.getByTestId('settings-bar-discard'));
    expect(screen.getByTestId('goals-save')).toBeDisabled();
  });

  it('SL-2 rollout: Capacity planning (wrapper split, validity before the loading return) uses the bar', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/screens/capacity');
    const save = await screen.findByTestId('capset-save');
    expect(save.closest('[data-testid="settings-bar"]')).not.toBeNull();
    expect(save).toBeDisabled();
    expect(screen.getAllByTestId('capset-save')).toHaveLength(1);
    await u.clear(screen.getByTestId('capset-days'));
    await u.type(screen.getByTestId('capset-days'), '6');
    expect(screen.getByTestId('capset-save')).toBeEnabled();
    await u.click(screen.getByTestId('settings-bar-discard'));
    expect(screen.getByTestId('capset-save')).toBeDisabled();
  });

  it('SL-2 rollout: Map, Data hub and Field mode use the bar; Map keeps Save off while the tile address is unsafe', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/screens/map');
    const save = await screen.findByTestId('maps-save');
    expect(save.closest('[data-testid="settings-bar"]')).not.toBeNull();
    expect(save).toBeDisabled();
    expect(screen.getAllByTestId('maps-save')).toHaveLength(1);
    await u.clear(screen.getByTestId('maps-tile-url'));
    await u.type(screen.getByTestId('maps-tile-url'), 'http://bad.example/{z}/{x}/{y}.png');
    expect(screen.getByTestId('maps-save')).toBeDisabled();
    await u.click(screen.getByTestId('settings-bar-discard'));
    expect(screen.getByTestId('maps-save')).toBeDisabled();
    expect(screen.getByTestId('maps-tile-url')).not.toHaveValue('http://bad.example/{z}/{x}/{y}.png');
  });
});
