import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ConfirmationsCard } from './ConfirmationsCard';
import { countdownSeconds, showConfirmations } from '@/lib/confirmPrefs';

beforeEach(() => { localStorage.clear(); });
const ui = async () => { await signIn('pm'); renderApp(<ConfirmationsCard />); await screen.findByTestId('ui-confirm-show'); };

describe('ConfirmationsCard (server profile)', () => {
  it('defaults: on, 5 seconds, no changed badge', async () => {
    await ui();
    expect(screen.getByTestId('ui-confirm-show')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('ui-confirm-secs')).toHaveValue('5');
    expect(screen.queryByTestId('changed-badge')).toBeNull();
  });
  it('turning confirmations off is saved to the profile, shows the badge, and reset puts it back', async () => {
    await ui();
    await userEvent.click(screen.getByTestId('ui-confirm-show'));
    await waitFor(() => expect(showConfirmations()).toBe(false));
    expect(await screen.findByTestId('changed-badge')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('reset-default'));
    await waitFor(() => expect(showConfirmations()).toBe(true));
  });
  it('the countdown length is chosen and reset to 5', async () => {
    await ui();
    await userEvent.selectOptions(screen.getByTestId('ui-confirm-secs'), '10');
    await waitFor(() => expect(countdownSeconds()).toBe(10));
    await userEvent.selectOptions(screen.getByTestId('ui-confirm-secs'), '0');
    await waitFor(() => expect(countdownSeconds()).toBe(0));
    await userEvent.click(await screen.findByTestId('reset-default'));
    await waitFor(() => expect(countdownSeconds()).toBe(5));
  });
  it('the preview dialog opens with OK counting and closes with Cancel', async () => {
    await ui();
    await userEvent.click(screen.getByTestId('ui-confirm-preview'));
    expect(screen.getByTestId('ui-confirm-demo-ok')).toBeDisabled();
    await userEvent.click(screen.getByTestId('ui-confirm-demo-cancel'));
    expect(screen.queryByTestId('ui-confirm-demo')).toBeNull();
  });
});
