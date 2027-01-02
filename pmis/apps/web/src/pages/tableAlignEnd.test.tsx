import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Sites } from './Sites';

/** Contract 0.15.4990: the table Display option "Text alignment" also takes End (data rows and column headers move together). */
describe('table text alignment: end', () => {
  it('offers Start, Center and End in the Layout panel, sets data-talign=end and remembers it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Sites />, { route: '/sites?layout=list' });
    await screen.findByTestId('site-row-TR101');
    await u.click(screen.getByTestId('sites-view'));
    const panel = await screen.findByTestId('sites-view-panel');
    expect(within(panel).getByTestId('display-align-start')).toBeInTheDocument();
    expect(within(panel).getByTestId('display-align-center')).toBeInTheDocument();
    await u.click(within(panel).getByTestId('display-align-end'));
    expect(screen.getByTestId('sites-list-card')).toHaveAttribute('data-talign', 'end');
    const saved = Object.keys(localStorage).find((k) => k.startsWith('workspace.table.sites.'));
    expect(JSON.parse(localStorage.getItem(saved!)!)).toMatchObject({ display: { align: 'end' } });
  }, 30_000);
});
