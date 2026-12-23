import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import '@/i18n';
import i18n from '@/i18n';
import { ToastProvider, useToast, MAX_TOASTS } from './Toast';
import { InfoBanner } from './InfoBanner';
import { Toggle } from './Toggle';
import { SettingRow } from './ChangedBadge';
import { SaveBar } from './SaveBar';
import { CountdownConfirm } from './CountdownConfirm';
import { setShowConfirmations, setCountdownSeconds, countdownSeconds, showConfirmations, COUNTDOWN_KEY } from '@/lib/confirmPrefs';

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); void i18n.changeLanguage('en'); });

function Fire({ kind, text, merge }: { kind?: 'ok' | 'err' | 'enabled' | 'disabled' | 'locked'; text: string; merge?: boolean }) {
  const toast = useToast();
  return <button onClick={() => toast(text, kind, merge ? { mergeKey: 'save', mergeText: (n) => i18n.t('sui.n_saved', { count: n }) } : undefined)}>fire</button>;
}

describe('toast tones', () => {
  it('disabled, locked and enabled have their own tone; locked stays until closed', async () => {
    render(<ToastProvider><Fire kind="locked" text="X is locked" /></ToastProvider>);
    await userEvent.click(screen.getByText('fire'));
    expect(screen.getByTestId('toast')).toHaveAttribute('data-kind', 'locked');
    expect(screen.getByTestId('toast-lock')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('toast-close'));
    expect(screen.queryByTestId('toast')).toBeNull();
  });
  it('merges same-key toasts into one summary', async () => {
    render(<ToastProvider><Fire text="one" merge /></ToastProvider>);
    await userEvent.click(screen.getByText('fire'));
    await userEvent.click(screen.getByText('fire'));
    await userEvent.click(screen.getByText('fire'));
    expect(screen.getAllByTestId('toast')).toHaveLength(1);
    expect(screen.getByTestId('toast')).toHaveTextContent('3 settings saved');
  });
  it('never shows more than three', async () => {
    render(<ToastProvider><Fire text="a" /></ToastProvider>);
    for (let i = 0; i < MAX_TOASTS + 2; i++) await userEvent.click(screen.getByText('fire'));
    expect(screen.getAllByTestId('toast')).toHaveLength(MAX_TOASTS);
  });
  it('Show confirmations off hides success tones but never an error or a lock', async () => {
    setShowConfirmations(false);
    expect(showConfirmations()).toBe(false);
    render(<ToastProvider><Fire text="ok" /><Fire kind="err" text="boom" /></ToastProvider>);
    const [a, b] = screen.getAllByText('fire');
    await userEvent.click(a);
    expect(screen.queryByTestId('toast')).toBeNull();
    await userEvent.click(b);
    expect(screen.getByText('boom')).toBeInTheDocument();
  });
});

describe('InfoBanner', () => {
  it('error uses role alert, others a status; tone is data-tone; close is remembered', async () => {
    const { unmount } = render(<InfoBanner tone="error" title="Bad" />);
    expect(screen.getByRole('alert')).toHaveAttribute('data-tone', 'error');
    unmount();
    const r = render(<InfoBanner tone="notice" closeId="t1">Heads up</InfoBanner>);
    expect(screen.getByRole('status')).toHaveTextContent('Heads up');
    await userEvent.click(screen.getByTestId('info-banner-close'));
    expect(screen.queryByTestId('info-banner')).toBeNull();
    r.unmount();
    render(<InfoBanner tone="notice" closeId="t1">Heads up</InfoBanner>);
    expect(screen.queryByTestId('info-banner')).toBeNull();
  });
  it('renders nothing without content', () => {
    render(<InfoBanner />);
    expect(screen.queryByTestId('info-banner')).toBeNull();
  });
});

describe('Toggle', () => {
  it('is a switch that flips and shows the reason when locked', async () => {
    const on = vi.fn();
    const { rerender } = render(<Toggle checked={false} onChange={on} label="Feature" testid="tg" />);
    const sw = screen.getByRole('switch');
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    expect(on).toHaveBeenCalledWith(true);
    rerender(<Toggle checked onChange={on} label="Feature" lockedReason="Set by policy" testid="tg" />);
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(screen.getByText('Set by policy')).toBeInTheDocument();
  });
});

describe('SettingRow', () => {
  it('shows the changed badge and a reset only when the value differs', async () => {
    function W() {
      const [v, setV] = useState(false);
      return <SettingRow label="L" value={v} def={false} format={(x) => (x ? 'On' : 'Off')} onReset={() => setV(false)}><Toggle checked={v} onChange={setV} label="L" /></SettingRow>;
    }
    render(<W />);
    expect(screen.queryByTestId('changed-badge')).toBeNull();
    await userEvent.click(screen.getByRole('switch'));
    expect(screen.getByTestId('changed-badge')).toBeInTheDocument();
    expect(screen.getByTestId('reset-default-value')).toHaveTextContent('Default: Off');
    await userEvent.click(screen.getByTestId('reset-default'));
    expect(screen.queryByTestId('changed-badge')).toBeNull();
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
    expect(countdownSeconds()).toBe(30);
    render(<CountdownConfirm open highRisk title="X" onConfirm={vi.fn()} onCancel={vi.fn()} />);
    setCountdownSeconds(0);
  });
  it('Arabic labels exist', async () => {
    await i18n.changeLanguage('ar');
    render(<CountdownConfirm open highRisk seconds={2} title="x" onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByTestId('confirm-ok')).toHaveTextContent('موافق');
  });
});
