import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Badge, Input, Switch } from '.';

describe('DS-4 stage 2 primitives', () => {
  it('Switch is a checkbox with role switch: same value, same events, test id kept', () => {
    const onChange = vi.fn();
    render(<Switch label="Active" description="Turns it on" data-testid="sw" checked={false} onChange={onChange} />);
    const sw = screen.getByTestId('sw') as HTMLInputElement;
    expect(sw).toHaveAttribute('role', 'switch');
    expect(sw.type).toBe('checkbox');
    expect(sw).toHaveAccessibleDescription('Turns it on');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/Active/)).toBe(sw);
  });
  it('Switch input covers the track inside a relative label, never a clipped sr-only box', () => {
    render(<Switch label="Active" data-testid="sw-cover" checked={false} onChange={() => {}} />);
    const sw = screen.getByTestId('sw-cover');
    // A clipped 1px input is intercepted by its label on a direct click and, with no
    // positioned ancestor, escapes a scrolling table wrapper and widens the page.
    expect(sw.className).not.toContain('sr-only');
    expect(sw.className).toContain('absolute');
    expect(sw.className).toContain('opacity-0');
    expect(sw.closest('label')?.className).toContain('relative');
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
    expect(screen.getByLabelText('Active')).toHaveAttribute('role', 'switch');
  });
});
