import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import { SettingsShell, useSettingsPageBar } from './SettingsShell';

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

  it('a page with several cards gets one bar row per card, each with its own Save and Discard', async () => {
    const u = userEvent.setup();
    const calls: string[] = [];
    function Two() {
      const [a, setA] = useState(false);
      const [b, setB] = useState(false);
      useSettingsPageBar({ id: 'a', dirty: a, saveTestId: 'a-save', onSave: () => calls.push('save-a'), onDiscard: () => setA(false) });
      useSettingsPageBar({ id: 'b', dirty: b, saveTestId: 'b-save', onSave: () => calls.push('save-b'), onDiscard: () => setB(false) });
      return <div><button type="button" data-testid="dirty-a" onClick={() => setA(true)}>a</button><button type="button" data-testid="dirty-b" onClick={() => setB(true)}>b</button></div>;
    }
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsShell><Two /></SettingsShell>} /></Routes>, { route: '/admin/settings/all' });
    expect(await screen.findByTestId('a-save')).toBeDisabled();
    expect(screen.getByTestId('b-save')).toBeDisabled();
    await u.click(screen.getByTestId('dirty-b'));
    expect(screen.getByTestId('a-save')).toBeDisabled();
    expect(screen.getByTestId('b-save')).toBeEnabled();
    await u.click(screen.getByTestId('b-save'));
    expect(calls).toEqual(['save-b']);
    await u.click(screen.getByTestId('settings-bar-discard-b'));
    expect(screen.getByTestId('b-save')).toBeDisabled();
  });

  it('the catch-up pages put their Save in the bar (SL-2): the page keeps no Save button of its own', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/data/schedules');
    const sel = (await screen.findByTestId('schedules-daily', {}, { timeout: 15_000 })) as HTMLSelectElement;
    expect(screen.getAllByTestId('schedules-save')).toHaveLength(1);
    expect(screen.getByTestId('schedules-save')).toBeDisabled();
    await u.selectOptions(sel, sel.value === '5' ? '6' : '5');
    expect(screen.getByTestId('schedules-save')).toBeEnabled();
    expect(screen.queryByTestId('schedules-discard')).toBeNull();
  }, 30_000);
  it('Calendar: the weekend card saves from the bar and keeps no Save button of its own (SL-2)', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('/admin/settings/sla/calendar');
    await screen.findByTestId('cal-weekend', {}, { timeout: 15_000 });
    expect(screen.getAllByTestId('weekend-save')).toHaveLength(1);
    expect(screen.getByTestId('weekend-save')).toBeDisabled();
    await u.click(screen.getByTestId('weekend-0'));
    expect(screen.getByTestId('weekend-save')).toBeEnabled();
    await u.click(screen.getByTestId('settings-bar-discard'));
    expect(screen.getByTestId('weekend-save')).toBeDisabled();
  }, 30_000);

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
});
