import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { MoreRowsNote } from './MoreRowsNote';

describe('MoreRowsNote', () => {
  it('says the list is cut when the server has more, and shows nothing when it is complete', () => {
    const u = render(<MoreRowsNote more shown={200} testid="n" />);
    expect(screen.getByTestId('n')).toHaveTextContent('200');
    u.rerender(<MoreRowsNote more={false} shown={12} testid="n" />);
    expect(screen.queryByTestId('n')).toBeNull();
  });
});
