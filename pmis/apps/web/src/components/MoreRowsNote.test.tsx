import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('offers Load more, calls it and goes busy while the next page loads', async () => {
    let n = 0;
    const u = userEvent.setup();
    const r = render(<MoreRowsNote more shown={200} testid="m" onMore={() => { n += 1; }} />);
    await u.click(screen.getByTestId('m-load'));
    expect(n).toBe(1);
    r.rerender(<MoreRowsNote more shown={200} testid="m" onMore={() => { n += 1; }} busy />);
    expect(screen.getByTestId('m-load')).toBeDisabled();
    r.rerender(<MoreRowsNote more shown={200} testid="m" />);
    expect(screen.queryByTestId('m-load')).toBeNull();
  });
});
