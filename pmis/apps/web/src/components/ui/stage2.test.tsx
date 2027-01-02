import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Badge, Input, Switch } from '.';

describe('DS-4 stage 2 primitives', () => {
  it('Switch is the Radix switch: role switch, aria-checked, same onChange contract, test id kept', () => {
    const onChange = vi.fn();
    render(<Switch label="Active" description="Turns it on" data-testid="sw" checked={false} onChange={onChange} />);
    const sw = screen.getByTestId('sw');
    expect(sw).toHaveAttribute('role', 'switch');
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAccessibleName('Active');
    expect(sw).toHaveAccessibleDescription('Turns it on');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].target.checked).toBe(true);
  });
  it('Switch track is the primitive itself, never a clipped sr-only input', () => {
    render(<Switch label="Active" data-testid="sw-cover" checked={false} onChange={() => {}} />);
    const sw = screen.getByTestId('sw-cover');
    expect(sw.className).toContain('ui-switch');
    expect(sw.className).not.toContain('sr-only');
    expect(sw.querySelector('.ui-switch-thumb')).not.toBeNull();
  });
  it('Switch shows the Saved confirmation only when saved', () => {
    const { rerender } = render(<Switch label="A" checked readOnly />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<Switch label="A" checked readOnly saved />);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
  it('Input and Badge wrap the existing classes', () => {
    render(<><Input aria-label="i" /><Badge>3</Badge></>);
    expect(screen.getByLabelText('i').className).toBe('input');
    expect(screen.getByText('3').className).toContain('rounded-full');
  });
});

describe('Switch in a table cell', () => {
  it('takes its name from aria-label when there is no visible label', () => {
    render(<Switch aria-label="Active" data-testid="cell" checked readOnly />);
    expect(screen.getByRole('switch', { name: 'Active' })).toBe(screen.getByTestId('cell'));
  });
});
