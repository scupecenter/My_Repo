import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { FormDialog } from './FormDialog';
import { setCountdownSeconds } from '@/lib/confirmPrefs';

beforeEach(() => { localStorage.clear(); });
afterEach(() => vi.useRealTimers());

describe('FormDialog highRisk', () => {
  it('OK counts down, Cancel has the focus, then OK turns red and submits', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const submit = vi.fn();
    render(<FormDialog open onClose={vi.fn()} title="Run" testid="d" withReason={false} highRisk submitLabel="Run it" onSubmit={submit} />);
    expect(screen.getByTestId('d-submit')).toBeDisabled();
    expect(screen.getByTestId('d-submit')).toHaveTextContent('Run it (5)');
    expect(screen.getByTestId('d-cancel')).toHaveFocus();
    act(() => { vi.advanceTimersByTime(5100); });
    expect(screen.getByTestId('d-submit')).toBeEnabled();
    expect(screen.getByTestId('d-submit').className).toContain('btn-danger');
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByTestId('d-submit'));
    expect(submit).toHaveBeenCalled();
  });
  it('the length comes from Settings; 0 turns the wait off', async () => {
    setCountdownSeconds(0);
    const submit = vi.fn();
    render(<FormDialog open onClose={vi.fn()} title="Run" testid="d" withReason={false} highRisk onSubmit={submit} />);
    expect(screen.getByTestId('d-submit')).toBeEnabled();
    await userEvent.click(screen.getByTestId('d-submit'));
    expect(submit).toHaveBeenCalled();
  });
  it('a normal dialog never waits', () => {
    render(<FormDialog open onClose={vi.fn()} title="Save" testid="d" withReason={false} onSubmit={vi.fn()} />);
    expect(screen.getByTestId('d-submit')).toBeEnabled();
    expect(screen.queryByTestId('d-announce')).toBeNull();
  });
});
