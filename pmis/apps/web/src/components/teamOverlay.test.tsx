import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Sites } from '@/pages/Sites';

/** N-087: the team overlay on the Sites calendar is a toggle, read only, coloured per person; an unclaimed task says so. */
describe('Sites calendar team overlay', () => {
  it('shows the planned team tasks with the person, and "not claimed" for an unclaimed one', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Sites />, { route: '/sites?layout=calendar' });
    await screen.findByTestId('sites-calendar');
    await u.click(await screen.findByTestId('sites-calendar-team'));
    const t = await screen.findByTestId('sites-calendar-title');
    for (let i = 0; i < 36 && !/March 2026/.test(t.textContent ?? ''); i++) await u.click(screen.getByTestId('sites-calendar-prev'));
    const cell = within(screen.getByRole('grid')).getAllByRole('gridcell').find((c) => c.getAttribute('data-date') === '2026-03-10')!;
    const items = within(cell).getAllByTestId('sites-calendar-item');
    expect(items[0]).toHaveTextContent('TR101 Survey (Sara)');
    expect(items[1]).toHaveTextContent('not claimed');
  });
});
