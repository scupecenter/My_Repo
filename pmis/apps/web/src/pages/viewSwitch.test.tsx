import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { ViewSwitch } from '@/components/ViewSwitch';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/** The shared view switch and its settings (migration 1047, contract 0.15.1047). */
function Demo() {
  const [v, setV] = useState('a');
  return <ViewSwitch id="demo" label="Demo" value={v} onChange={setV} options={['a', 'b', 'c'].map((x) => ({ value: x, label: x, testid: `demo-${x}` }))} />;
}

describe('ViewSwitch', () => {
  beforeEach(() => localStorage.clear());

  it('presses one option, and the arrow keys, Home and End move the choice', async () => {
    const u = userEvent.setup();
    render(<QueryClientProvider client={new QueryClient()}><Demo /></QueryClientProvider>);
    expect(screen.getByTestId('demo-a')).toHaveAttribute('aria-pressed', 'true');
    await u.click(screen.getByTestId('demo-b'));
    expect(screen.getByTestId('demo-b')).toHaveAttribute('aria-pressed', 'true');
    await u.keyboard('{ArrowRight}');
    expect(screen.getByTestId('demo-c')).toHaveAttribute('aria-pressed', 'true');
    await u.keyboard('{Home}');
    expect(screen.getByTestId('demo-a')).toHaveAttribute('aria-pressed', 'true');
    await u.keyboard('{End}');
    expect(screen.getByTestId('demo-c')).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('pmis.view.demo')).toBeNull(); // not remembered unless Settings says so
  });

  it('Settings sets the default calendar view and remembering, with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/view-switch' });
    await screen.findByTestId('page-vss');
    expect(screen.getByTestId('vss-save')).toBeDisabled();
    await u.selectOptions(screen.getByTestId('vss-default'), 'week');
    await u.click(screen.getByTestId('vss-remember'));
    await u.click(screen.getByTestId('vss-save'));
    await u.type(await screen.findByTestId('vss-dialog-reason'), 'One view for everyone');
    await u.click(screen.getByTestId('vss-dialog-submit'));
    const s = await api.get<{ sections: { view_switch: { calendar_default: string; remember: boolean } } }>('/settings/ui-features');
    expect(s.sections.view_switch).toEqual({ calendar_default: 'week', remember: true });
  });
});
