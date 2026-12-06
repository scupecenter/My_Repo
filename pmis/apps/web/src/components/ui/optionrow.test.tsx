import { render, screen } from '@testing-library/react';
import { OptionRow, OptionChip, OptionGroup } from './OptionRow';

describe('OptionRow', () => {
  it('renders the control beside its label and keeps the label association', () => {
    render(<OptionRow control={<input type="checkbox" data-testid="c" />} label="Weekend" />);
    expect(screen.getByLabelText('Weekend')).toBe(screen.getByTestId('c'));
  });
  it('renders the hint under the label text and dims when disabled', () => {
    render(<OptionRow control={<input type="checkbox" disabled />} label="Apply" hint="Only new rows" />);
    expect(screen.getByText('Only new rows')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Apply/ }).closest('label')!.className).toContain('opacity-60');
  });
});

describe('OptionChip', () => {
  it('hides the radio and styles the chip from the checked state', () => {
    render(<OptionChip testid="k" control={<input type="radio" name="g" checked readOnly />} label="Info" />);
    const chip = screen.getByTestId('k');
    expect(chip.className).toContain('border-accent');
    expect(chip.querySelector('input')!.className).toContain('sr-only');
  });
  it('uses the idle styling when unchecked', () => {
    render(<OptionChip testid="k" control={<input type="radio" name="g" checked={false} readOnly />} label="Info" />);
    expect(screen.getByTestId('k').className).toContain('border-line');
  });
});

describe('OptionGroup', () => {
  it('renders a fieldset legend and an optional group hint', () => {
    render(<OptionGroup legend="Kind" hint="Pick one"><OptionRow control={<input type="radio" name="x" />} label="A" /></OptionGroup>);
    expect(screen.getByText('Kind')).toBeInTheDocument();
    expect(screen.getByText('Pick one')).toBeInTheDocument();
    expect(screen.getByLabelText('A').closest('fieldset')).toContainElement(screen.getByText('Kind'));
  });
});
