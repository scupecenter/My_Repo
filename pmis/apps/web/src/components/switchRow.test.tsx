import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { SwitchRow } from './SwitchRow';
import '@/i18n';

function Demo({ def }: { def?: boolean }) {
  const [on, setOn] = useState(true);
  return <SwitchRow label="Grouping" checked={on} def={def} onChange={setOn} testid="sw" />;
}

describe('SwitchRow', () => {
  it('is a switch with its label as the name', () => {
    render(<Demo />);
    expect(screen.getByRole('switch', { name: 'Grouping' })).toHaveAttribute('aria-checked', 'true');
  });
  it('without a default it never shows the changed badge', async () => {
    render(<Demo />);
    await userEvent.click(screen.getByTestId('sw'));
    expect(screen.queryByTestId('changed-badge')).toBeNull();
  });
  it('with a default it shows the changed badge when different, and reset puts the default back', async () => {
    render(<Demo def />);
    expect(screen.queryByTestId('changed-badge')).toBeNull();
    await userEvent.click(screen.getByTestId('sw'));
    expect(screen.getByTestId('sw')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('changed-badge')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('reset-default'));
    expect(screen.getByTestId('sw')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('changed-badge')).toBeNull();
  });
});
