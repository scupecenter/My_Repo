import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { ToastProvider } from './Toast';
import { ConfirmationsCard } from './ConfirmationsCard';
import { countdownSeconds, showConfirmations } from '@/lib/confirmPrefs';

beforeEach(() => { localStorage.clear(); });
const ui = () => render(<ToastProvider><ConfirmationsCard /></ToastProvider>);

describe('ConfirmationsCard', () => {
  it('defaults: on, 5 seconds, no changed badge', () => {
    ui();
    expect(screen.getByTestId('ui-confirm-show')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('ui-confirm-secs')).toHaveValue('5');
    expect(screen.queryByTestId('changed-badge')).toBeNull();
  });
  it('turning confirmations off saves at once, shows the badge, and reset puts it back', async () => {
    ui();
    await userEvent.click(screen.getByTestId('ui-confirm-show'));
    expect(showConfirmations()).toBe(false);
    expect(screen.getByTestId('changed-badge')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('reset-default'));
    expect(showConfirmations()).toBe(true);
  });
  it('the countdown length is chosen and reset to 5', async () => {
    ui();
    await userEvent.selectOptions(screen.getByTestId('ui-confirm-secs'), '10');
    expect(countdownSeconds()).toBe(10);
    await userEvent.selectOptions(screen.getByTestId('ui-confirm-secs'), '0');
    expect(countdownSeconds()).toBe(0);
    await userEvent.click(screen.getByTestId('reset-default'));
    expect(countdownSeconds()).toBe(5);
  });
  it('the preview dialog opens with OK counting and closes with Cancel', async () => {
    ui();
    await userEvent.click(screen.getByTestId('ui-confirm-preview'));
    expect(screen.getByTestId('ui-confirm-demo-ok')).toBeDisabled();
    await userEvent.click(screen.getByTestId('ui-confirm-demo-cancel'));
    expect(screen.queryByTestId('ui-confirm-demo')).toBeNull();
  });
});
