import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { FinanceHubSettings } from './settings/FinanceHubSettings';

describe('S5: the invoice aging bands are a list of 2 to 6 bounds in Settings', () => {
  it('adds a bound, removes one, and keeps at least two', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<FinanceHubSettings />);
    await screen.findByTestId('fh-aging-list');
    await waitFor(() => expect(screen.getByTestId('fh-aging-1')).toBeInTheDocument());
    expect(screen.queryByTestId('fh-aging-2')).toBeNull();
    expect(screen.queryByTestId('fh-aging-drop-0')).toBeNull();
    await u.click(screen.getByTestId('fh-aging-add'));
    expect(screen.getByTestId('fh-aging-2')).toHaveValue(90);
    await u.click(screen.getByTestId('fh-aging-drop-0'));
    expect(screen.queryByTestId('fh-aging-2')).toBeNull();
    expect(screen.queryByTestId('fh-aging-drop-0')).toBeNull();
  }, 20_000);
});

describe('S5: the list never exceeds six bounds', () => {
  it('hides the add button at six bounds and shows it again when one is removed', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<FinanceHubSettings />);
    await screen.findByTestId('fh-aging-list');
    await waitFor(() => expect(screen.getByTestId('fh-aging-1')).toBeInTheDocument());
    for (let i = 0; i < 4; i++) await u.click(screen.getByTestId('fh-aging-add'));
    expect(screen.getByTestId('fh-aging-5')).toBeInTheDocument();
    expect(screen.queryByTestId('fh-aging-add')).toBeNull();
    await u.click(screen.getByTestId('fh-aging-drop-5'));
    expect(screen.queryByTestId('fh-aging-5')).toBeNull();
    expect(screen.getByTestId('fh-aging-add')).toBeInTheDocument();
  }, 20_000);
});
