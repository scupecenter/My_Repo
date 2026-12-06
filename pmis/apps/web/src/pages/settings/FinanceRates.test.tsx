import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { FinanceRates } from './FinanceRates';

describe('Settings, Finance hub: hourly rates per role', () => {
  it('adds a role with a rate and opens the reason dialog to save it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<FinanceRates />, { route: '/' });
    expect(await screen.findByTestId('fr-empty')).toBeInTheDocument();
    const add = screen.getByTestId('fr-add') as HTMLSelectElement;
    await waitFor(() => expect(add.options.length).toBeGreaterThan(1));
    const code = add.options[1]!.value;
    await u.selectOptions(add, code);
    const hourly = await screen.findByTestId(`fr-hourly-${code}`);
    await u.clear(hourly);
    await u.type(hourly, '45');
    await u.click(screen.getByTestId('fr-save'));
    expect(await screen.findByTestId('fr-dialog')).toBeInTheDocument();
  });
});
