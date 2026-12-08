import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { CutListNote } from './CutListNote';

describe('CutListNote', () => {
  it('shows when the answer may be cut and nothing otherwise', () => {
    const u = render(<CutListNote cut shown={500} testid="c" />);
    expect(screen.getByTestId('c')).toHaveTextContent('500');
    u.rerender(<CutListNote cut={false} shown={3} testid="c" />);
    expect(screen.queryByTestId('c')).toBeNull();
    u.rerender(<CutListNote cut={undefined} shown={3} testid="c" />);
    expect(screen.queryByTestId('c')).toBeNull();
  });
});
