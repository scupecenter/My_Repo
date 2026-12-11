import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { SettingRow } from './ChangedBadge';
import { Toggle } from './Toggle';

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
