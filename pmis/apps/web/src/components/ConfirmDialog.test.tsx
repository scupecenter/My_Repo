import { fireEvent, render, screen, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLocale } from '@/i18n';
import { ConfirmDialog } from './ConfirmDialog';

// DAY1-13: the shared confirmation before deleting or cancelling something important.
describe('ConfirmDialog', () => {
  beforeEach(() => applyLocale('en'));
  afterEach(() => vi.useRealTimers());

  it('focuses Cancel, confirms on OK and cancels on Cancel', () => {
    const onConfirm = vi.fn(), onCancel = vi.fn();
    render(<ConfirmDialog open title="Delete the template?" onConfirm={onConfirm} onCancel={onCancel} confirmLabel="Delete" />);
    expect(screen.getByTestId('confirm-cancel')).toHaveFocus();
    fireEvent.click(screen.getByTestId('confirm-ok'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('confirm-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('highRisk without a countdown asks right away with the danger button', () => {
    render(<ConfirmDialog open highRisk seconds={0} title="Delete?" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByTestId('confirm-ok')).not.toBeDisabled();
    expect(screen.getByTestId('confirm-ok').className).toContain('btn-danger');
  });

  it('highRisk with a countdown keeps OK disabled until the seconds pass, announced once', () => {
    vi.useFakeTimers();
    render(<ConfirmDialog open highRisk seconds={3} title="Delete?" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByTestId('confirm-ok')).toBeDisabled();
    expect(screen.getByTestId('confirm-announce').textContent).toContain('3');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByTestId('confirm-ok')).not.toBeDisabled();
    expect(screen.getByTestId('confirm-ok').className).toContain('btn-danger');
  });

  it('closing the dialog cancels', () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog open title="Delete?" onConfirm={() => {}} onCancel={onCancel} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
