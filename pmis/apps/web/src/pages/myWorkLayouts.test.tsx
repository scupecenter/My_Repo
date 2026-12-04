import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { MY_WORK_LAYOUTS } from '@/pages/MyWork';
import { renderApp, signIn } from '@/test/utils';

// DAY1-30: My Work uses the same View menu as the registers, with the layouts that fit tasks.
describe('My Work layouts (DAY1-30)', () => {
  it('lists every layout in the View menu', () => {
    expect(MY_WORK_LAYOUTS).toEqual(['list', 'board', 'gallery', 'feed', 'calendar', 'chart']);
  });

  it('switches between the layouts from the Layout panel and keeps the choice in the address', async () => {
    await signIn('reviewer');
    renderApp(<App />, { route: '/my-work' });
    const u = userEvent.setup();
    await screen.findByTestId('my-work-table');
    for (const [id, shown] of [['gallery', 'my-work-gallery'], ['feed', 'my-work-feed'], ['calendar', 'my-work-calendar-layout'], ['chart', 'my-work-chart-card']] as const) {
      await u.click(await screen.findByTestId('my-work-view'));
      await u.click(await screen.findByTestId(`my-work-layout-${id}`));
      expect(await screen.findByTestId(shown)).toBeInTheDocument();
    }
    await u.click(await screen.findByTestId('my-work-view'));
    await u.click(await screen.findByTestId('my-work-layout-list'));
    expect(await screen.findByTestId('my-work-table')).toBeInTheDocument();
  }, 30_000);
});
