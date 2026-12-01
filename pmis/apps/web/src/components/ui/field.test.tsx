import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Field } from './Field';
import { Input } from './Input';
import { SettingsEmpty } from './SettingsEmpty';

describe('DS-12 Field', () => {
  it('links the label, the hint and the error to the control', () => {
    render(<Field label="Weeks" hint="Between 1 and 12" error="Too many" required><Input data-testid="c" /></Field>);
    const c = screen.getByLabelText(/Weeks/);
    expect(c).toBe(screen.getByTestId('c'));
    expect(c).toHaveAttribute('aria-required', 'true');
    expect(c).toHaveAttribute('aria-invalid', 'true');
    const ids = (c.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids).toHaveLength(2);
    expect(document.getElementById(ids[0]!)).toHaveTextContent('Between 1 and 12');
    expect(screen.getByRole('alert')).toHaveTextContent('Too many');
  });
  it('keeps the id and the description the control already has, and adds nothing without hint, error or required', () => {
    render(<Field label="Name"><select id="mine" aria-describedby="x" data-testid="s" /></Field>);
    const s = screen.getByTestId('s');
    expect(s).toHaveAttribute('id', 'mine');
    expect(s).toHaveAttribute('aria-describedby', 'x');
    expect(s).not.toHaveAttribute('aria-invalid');
    expect(s).not.toHaveAttribute('aria-required');
    expect(screen.getByLabelText('Name')).toBe(s);
  });
});

describe('DS-12 SettingsEmpty', () => {
  it('shows the title, the hint and the one action', () => {
    render(<SettingsEmpty testid="e" title="No rules yet" hint="Add the first rule" action={<button type="button">Add</button>} />);
    expect(screen.getByTestId('e')).toHaveTextContent('No rules yet');
    expect(screen.getByTestId('e')).toHaveTextContent('Add the first rule');
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });
});
