import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NoAccess } from './NoAccess';

describe('NoAccess', () => {
  it('shows the one line with the caller test id, as a note', () => {
    render(<NoAccess testid="x" />);
    expect(screen.getByTestId('x')).toHaveAttribute('data-no-access');
    expect(screen.getByRole('note')).toBeInTheDocument();
  });
});
