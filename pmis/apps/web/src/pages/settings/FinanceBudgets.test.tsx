import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { FinanceBudgets } from './FinanceBudgets';

describe('Settings, Finance hub: budgets', () => {
  it('adds a contractor line, sets the planned amount, and saves it with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<FinanceBudgets />, { route: '/' });
    expect(await screen.findByTestId('fb-empty')).toBeInTheDocument();
    const sel = screen.getByTestId('fb-add-party') as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBeGreaterThan(1));
    await u.selectOptions(sel, sel.options[1]!.value);
    const input = await screen.findByTestId(`fb-planned-party-${sel.options[1]!.value}`);
    await u.clear(input);
    await u.type(input, '5000');
    expect(input).toHaveValue(5000);
    await u.click(screen.getByTestId('fb-save'));
    expect(await screen.findByTestId('fb-dialog')).toBeInTheDocument();
  });
});
