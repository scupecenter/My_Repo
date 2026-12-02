import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Field } from './Field';
import { Input } from './Input';

describe('Field', () => {
  it('ties label, hint and error to the control', () => {
    render(<Field label="Name" hint="Shown in lists" error="Required" required><Input data-testid="f" /></Field>);
    const c = screen.getByLabelText(/Name/);
    expect(c).toBe(screen.getByTestId('f'));
    expect(c).toHaveAttribute('aria-invalid', 'true');
    expect(c.getAttribute('aria-describedby')?.split(' ')).toHaveLength(2);
    expect(screen.getByRole('alert')).toHaveTextContent('Required');
  });
  it('keeps the control\'s own aria-invalid and describedby when the field has none', () => {
    render(<Field label="Date"><input data-testid="d" aria-invalid aria-describedby="own-note" /></Field>);
    expect(screen.getByTestId('d')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId('d')).toHaveAttribute('aria-describedby', 'own-note');
  });
  it('keeps an id the control already has and omits empty notes', () => {
    render(<Field label="Code"><Input id="mine" /></Field>);
    expect(screen.getByLabelText('Code')).toHaveAttribute('id', 'mine');
    expect(screen.getByLabelText('Code')).not.toHaveAttribute('aria-describedby');
  });
  it('renders the suffix beside the control and still wires the label', () => {
    render(<Field label="Rows" suffix={<span data-testid="unit">rows</span>}><input data-testid="n" /></Field>);
    expect(screen.getByLabelText('Rows')).toBe(screen.getByTestId('n'));
    expect(screen.getByTestId('unit')).toBeInTheDocument();
    expect(screen.getByTestId('n').parentElement).toContainElement(screen.getByTestId('unit'));
  });
});
