import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DashboardSkeleton } from './DashboardSkeleton';

describe('DashboardSkeleton (FINAL-D5)', () => {
  it('is a busy status region with no interactive element', () => {
    render(<DashboardSkeleton />);
    const el = screen.getByTestId('dash-skeleton');
    expect(el).toHaveAttribute('aria-busy', 'true');
    expect(el.querySelectorAll('button, a, input').length).toBe(0);
  });
});
