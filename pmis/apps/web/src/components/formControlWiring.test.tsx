import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FormControl } from './ui/FormControl';

// TEST2-22: an error is announced with its field: the control carries aria-invalid and
// aria-describedby pointing at the validation line, and a description the control already
// carries is kept, not replaced.
describe('FormControl error wiring', () => {
  it('links the validation message to the control', () => {
    render(
      <FormControl label="Site code" validation={{ tone: 'error', message: 'Code is required' }} validationTestId="code-error">
        <input data-testid="code" />
      </FormControl>,
    );
    const input = screen.getByTestId('code');
    const error = screen.getByTestId('code-error');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toContain(error.id);
    expect(screen.getByText('Site code')).toHaveAttribute('for', input.id);
  });
  it('keeps a description the control already carries', () => {
    render(
      <>
        <span id="code-hint">As printed on the permit</span>
        <FormControl label="Site code" caption="Six characters" validation={{ tone: 'error', message: 'Too short' }}>
          <input data-testid="code" aria-describedby="code-hint" />
        </FormControl>
      </>,
    );
    const describedBy = screen.getByTestId('code').getAttribute('aria-describedby') ?? '';
    expect(describedBy).toContain('code-hint');
    expect(describedBy.split(' ')).toHaveLength(3);
  });
  it('no validation means no invalid mark', () => {
    render(
      <FormControl label="Region">
        <input data-testid="region" />
      </FormControl>,
    );
    expect(screen.getByTestId('region')).not.toHaveAttribute('aria-invalid');
  });
});
