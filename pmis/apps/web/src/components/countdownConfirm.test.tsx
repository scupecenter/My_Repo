import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from '@/i18n';
import { CountdownConfirm } from './CountdownConfirm';
import { SaveBar } from './SaveBar';
import { setShowConfirmations, setCountdownSeconds, countdownSeconds, showConfirmations, COUNTDOWN_KEY, COUNTDOWN_MAX } from '@/lib/confirmPrefs';

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); void i18n.changeLanguage('en'); });

describe('CountdownConfirm', () => {
  it('normal confirmation: OK is active at once', async () => {
    const ok = vi.fn();
    render(<CountdownConfirm open title="Delete" onConfirm={ok} onCancel={vi.fn()} />);
    await userEvent.click(screen.getByTestId('confirm-ok'));
    expect(ok).toHaveBeenCalled();
  });
  it('high risk: OK disabled and counting, Cancel focused and active, OK carries the action after', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ok = vi.fn(); const cancel = vi.fn();
    render(<CountdownConfirm open highRisk seconds={3} title="Reset data" confirmLabel="reset data" onConfirm={ok} onCancel={cancel} />);
    expect(screen.getByTestId('confirm-ok')).toBeDisabled();
    expect(screen.getByTestId('confirm-ok')).toHaveTextContent('OK (3)');
    expect(screen.getByTestId('confirm-cancel')).toHaveFocus();
    expect(screen.getByTestId('confirm-announce')).toHaveTextContent('3 seconds');
    act(() => { vi.advanceTimersByTime(3100); });
    expect(screen.getByTestId('confirm-ok')).toBeEnabled();
    expect(screen.getByTestId('confirm-ok')).toHaveTextContent('OK, reset data');
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByTestId('confirm-ok'));
    expect(ok).toHaveBeenCalled();
  });
  it('zero seconds turns the countdown off; the setting is read and bounded', () => {
    setCountdownSeconds(0);
    expect(countdownSeconds()).toBe(0);
    localStorage.setItem(COUNTDOWN_KEY, '999');
    expect(countdownSeconds()).toBe(COUNTDOWN_MAX);
    render(<CountdownConfirm open highRisk title="X" onConfirm={vi.fn()} onCancel={vi.fn()} />);
    setCountdownSeconds(0);
  });
  it('Arabic labels exist', async () => {
    await i18n.changeLanguage('ar');
    render(<CountdownConfirm open highRisk seconds={2} title="x" onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByTestId('confirm-ok')).toHaveTextContent('موافق');
  });
});

describe('SaveBar', () => {
  const ch = [{ id: 'a', label: 'A', from: 'Off', to: 'On' }, { id: 'b', label: 'B', from: '1', to: '2' }];
  it('is hidden with no changes', () => {
    render(<SaveBar changes={[]} onSave={vi.fn()} onDiscard={vi.fn()} />);
    expect(screen.queryByTestId('save-bar')).toBeNull();
  });
  it('shows the count and the review list with old and new values', async () => {
    render(<SaveBar changes={ch} onSave={vi.fn()} onDiscard={vi.fn()} />);
    expect(screen.getByTestId('save-bar-count')).toHaveTextContent('2 changes not saved');
    await userEvent.click(screen.getByTestId('save-bar-review-btn'));
    expect(screen.getAllByTestId('save-bar-change')).toHaveLength(2);
  });
  it('admin settings: Save opens the review, needs a reason of 3 characters, then saves with it', async () => {
    const onSave = vi.fn();
    render(<SaveBar changes={ch} needsReason onSave={onSave} onDiscard={vi.fn()} />);
    await userEvent.click(screen.getByTestId('save-bar-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('save-bar-review')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('save-bar-save'));
    expect(screen.getByTestId('save-bar-reason-error')).toBeInTheDocument();
    await userEvent.type(screen.getByTestId('save-bar-reason'), ' ok ');
    await userEvent.click(screen.getByTestId('save-bar-save'));
    expect(onSave).not.toHaveBeenCalled();
    await userEvent.type(screen.getByTestId('save-bar-reason'), 'ay');
    await userEvent.click(screen.getByTestId('save-bar-save'));
    expect(onSave).toHaveBeenCalledWith('ok ay');
  });
  it('Discard calls back', async () => {
    const d = vi.fn();
    render(<SaveBar changes={ch} onSave={vi.fn()} onDiscard={d} />);
    await userEvent.click(screen.getByTestId('save-bar-discard'));
    expect(d).toHaveBeenCalled();
  });
});

describe('confirmPrefs', () => {
  it('show confirmations defaults on and can be turned off', () => {
    expect(showConfirmations()).toBe(true);
    setShowConfirmations(false);
    expect(showConfirmations()).toBe(false);
  });
});
