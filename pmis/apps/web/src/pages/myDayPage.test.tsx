import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyDay } from './MyDay';
import { InterfaceSettings } from './settings/InterfaceSettings';
import { MyWork } from './MyWork';

/** R2-10: the My day page (counts, late, due today, awaiting approval, today's Daily Plan), reached from the strip on My Work. */
describe('R2-10: the My day page', () => {
  it('opens from the strip and shows its six blocks, each with a link to its full screen', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/my-work" element={<MyWork />} /><Route path="/my-work/my-day" element={<MyDay />} /></Routes>, { route: '/my-work' });
    await u.click(await screen.findByTestId('my-day-page-link'));
    expect(await screen.findByTestId('page-my-day')).toBeInTheDocument();
    for (const k of ['late', 'due_today', 'awaiting', 'mentions', 'followups', 'plan']) {
      expect(screen.getByTestId(`my-day-block-${k}`)).toBeInTheDocument();
      expect(screen.getByTestId(`my-day-count-${k}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('my-day-open-mentions')).toHaveAttribute('href', '/inbox');
    expect(screen.getByTestId('my-day-open-awaiting')).toHaveAttribute('href', '/approvals');
    expect(screen.getByTestId('my-day-open-plan')).toHaveAttribute('href', '/my-work/daily-plan');
    expect(screen.queryByTestId('my-day-page-link')).toBeNull();
  });

  it('a block switched off in Settings > Screens > Interface leaves the page', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const view = renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await u.click(await screen.findByTestId('ui-my-day-block-plan'));
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Plan block not needed on this page');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ui-dialog')).not.toBeInTheDocument());
    view.unmount();
    renderApp(<Routes><Route path="/my-work/my-day" element={<MyDay />} /></Routes>, { route: '/my-work/my-day' });
    expect(await screen.findByTestId('my-day-block-late')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('my-day-block-plan')).toBeNull());
  });
});
