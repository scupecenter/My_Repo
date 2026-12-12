import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { Toggle } from './Toggle';
import { Switch } from './Switch';

/**
 * S2-1, must-have م-14: RTL, reduced-motion and high-contrast behaviour of the
 * single Toggle is pinned here. The switch flips in RTL because the knob is
 * placed by flex justification (inline-start / inline-end follow the document
 * direction); it is never colour-only because the knob position differs;
 * motion is removed under prefers-reduced-motion; the track keeps a visible
 * border under forced-colors.
 */
describe('Toggle (the one switch)', () => {
  it('is a button with switch role, toggles on click and on Space, and reports aria-checked', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<Toggle checked={false} onChange={onChange} label="Alerts" testid="t" />);
    const btn = screen.getByTestId('t');
    expect(btn).toHaveAttribute('role', 'switch');
    expect(btn).toHaveAttribute('aria-checked', 'false');
    await user.click(btn);
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<Toggle checked onChange={onChange} label="Alerts" testid="t" />);
    expect(screen.getByTestId('t')).toHaveAttribute('aria-checked', 'true');
    await user.keyboard(' ');
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('flips in RTL: the knob sits at the inline-end when on, inline-start when off', () => {
    const { rerender } = render(
      <div dir="rtl">
        <Toggle checked={false} onChange={() => {}} testid="t" ariaLabel="Switch" />
      </div>,
    );
    const btn = screen.getByTestId('t');
    expect(btn.closest('div[dir="rtl"]')).not.toBeNull();
    expect(btn.className).toContain('justify-start');
    rerender(
      <div dir="rtl">
        <Toggle checked onChange={() => {}} testid="t" ariaLabel="Switch" />
      </div>,
    );
    expect(screen.getByTestId('t').className).toContain('justify-end');
  });

  it('a locked row shows the reason, is disabled, and never calls onChange', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Toggle checked onChange={onChange} label="Retention" lockedReason="Set by the System Admin" testid="t" />);
    const btn = screen.getByTestId('t');
    expect(btn).toBeDisabled();
    expect(screen.getByText(/Set by the System Admin/)).toBeTruthy();
    await user.click(btn);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('removes motion under prefers-reduced-motion and keeps a border under forced-colors', () => {
    render(<Toggle checked={false} onChange={() => {}} testid="t" ariaLabel="Switch" />);
    const cls = screen.getByTestId('t').className;
    expect(cls).toContain('motion-reduce:transition-none');
    expect(cls).toContain('forced-colors:border');
  });

  it('Switch is only a thin wrapper around Toggle', async () => {
    const onCheckedChange = vi.fn();
    const user = userEvent.setup();
    render(<Switch checked={false} onCheckedChange={onCheckedChange} label="Mail" testid="s" />);
    expect(screen.getByTestId('s')).toHaveAttribute('role', 'switch');
    await user.click(screen.getByTestId('s'));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });
});
