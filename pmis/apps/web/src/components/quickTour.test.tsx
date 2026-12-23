import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Quick tour', () => {
  it('does not open by itself; opens from the shortcuts list and walks the 5 steps', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<App />, { route: '/my-work' });
    await screen.findByTestId('my-work-calendar');
    expect(screen.queryByTestId('quick-tour')).toBeNull();
    // The calendar proves the page data landed, not that Shell's passive-effect keydown
    // listener (ShortcutsHelp) is attached yet: under CI load a single '?' fired before
    // that effect ran is lost for good and the list never opens (#4371 Web). Pressing '?'
    // is idempotent while the list is open, so press until the list is actually there,
    // inside the same asyncUtilTimeout budget findBy had.
    await waitFor(() => {
      fireEvent.keyDown(document.body, { key: '?' });
      expect(screen.getByTestId('shortcuts-tour')).toBeInTheDocument();
    });
    await u.click(screen.getByTestId('shortcuts-tour'));
    expect(await screen.findByTestId('quick-tour')).toBeInTheDocument();
    for (let k = 0; k < 4; k++) await u.click(screen.getByTestId('tour-next'));
    expect(screen.getByTestId('tour-step')).toHaveTextContent('5');
    await u.click(screen.getByTestId('tour-next'));
    expect(screen.queryByTestId('quick-tour')).toBeNull();
  });
});
