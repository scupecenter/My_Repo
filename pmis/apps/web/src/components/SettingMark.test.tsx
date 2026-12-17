import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SettingMark } from './SettingMark';

describe('SettingMark', () => {
  it('shows nothing while the value equals the default', () => {
    render(<SettingMark testid="m" value={14} def={14} onReset={() => {}} />);
    expect(screen.queryByTestId('m')).toBeNull();
  });
  it('shows the marker and puts the default back on reset', async () => {
    const onReset = vi.fn();
    render(<SettingMark testid="m" value={30} def={14} onReset={onReset} />);
    expect(screen.getByTestId('m')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('m-reset'));
    expect(onReset).toHaveBeenCalledOnce();
  });
  it('hides the reset button when the user cannot edit', () => {
    render(<SettingMark testid="m" value={30} def={14} onReset={() => {}} disabled />);
    expect(screen.getByTestId('m')).toBeInTheDocument();
    expect(screen.queryByTestId('m-reset')).toBeNull();
  });
});
