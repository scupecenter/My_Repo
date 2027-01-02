import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Sparkline } from './dashboardSpark';

describe('Sparkline (0.15.804)', () => {
  it('draws nothing for fewer than two points', () => {
    const { container } = render(<Sparkline points={[{ date: '2026-01-07', actual_pct: 5 }]} testid="s" />);
    expect(container.querySelector('svg')).toBeNull();
  });
  it('draws a line with a text alternative for two or more points', () => {
    render(<Sparkline points={[{ date: '2026-01-07', actual_pct: 5 }, { date: '2026-01-14', actual_pct: 9 }]} testid="s" />);
    expect(screen.getByTestId('s').querySelector('path')).not.toBeNull();
    expect(screen.getByTestId('s')).toHaveAttribute('aria-label');
  });
});
