import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Sites } from './Sites';

/** REN-1d: a saved view of the Site list keeps the board layout and its swimlane. */
const Where = () => { const l = useLocation(); return <output data-testid="where">{l.search}</output>; };
const where = () => screen.getByTestId('where').textContent ?? '';
const options = () => within(screen.getByTestId('views-select')).getAllByRole('option').map((o) => o.textContent);

describe('REN-1d saved view of the Site board', () => {
  it('saves layout=board with the region swimlane and brings it back', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<><Sites /><Where /></>, { route: '/sites?layout=board&lane=region' });
    await screen.findByTestId('views-save');
    await u.click(screen.getByTestId('views-save'));
    await u.type(screen.getByTestId('views-name'), 'Board by region');
    await u.click(screen.getByTestId('views-name-ok'));
    await waitFor(() => expect(options()).toContain('Board by region'));

    await u.click(screen.getByTestId('sites-view'));
    await u.selectOptions(await screen.findByTestId('sites-board-swimlane'), 'none');
    expect(where()).not.toContain('lane=');
    await u.selectOptions(screen.getByTestId('views-select'), screen.getByRole('option', { name: 'Board by region' }));
    await waitFor(() => expect(where()).toContain('lane=region'));
    expect(where()).toContain('layout=board');
  }, 30_000);
});
