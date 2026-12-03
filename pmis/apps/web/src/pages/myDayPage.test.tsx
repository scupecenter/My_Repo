import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyDay } from './MyDay';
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
});
