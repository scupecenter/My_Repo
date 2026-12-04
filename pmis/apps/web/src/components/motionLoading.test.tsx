import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { LoadingSkeleton } from './States';

describe('MO-2 loading skeletons', () => {
  it.each(['rows', 'table', 'cards', 'form'] as const)('draws the %s shape', (shape) => {
    render(<LoadingSkeleton shape={shape} />);
    expect(screen.getByTestId('state-loading')).toHaveAttribute('data-shape', shape);
  });
});

describe('MO-2 staggered card reveal', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  it('the register gallery grid staggers its first cards, only for 60 cards or fewer', () => {
    const src = read('./RegisterViews.tsx');
    expect(src).toMatch(/records\.length <= 60 \? ' motion-stagger'/);
    expect(src).toContain('data-testid="register-gallery-grid"');
  });
  it('the dashboard hub tiles stagger', () => {
    expect(read('../pages/dashboardHubCards.tsx')).toContain('lg:grid-cols-4 motion-stagger');
  });
  it('the stagger rule is the one existing motion-stagger class, which reduced motion already stills', () => {
    expect(read('../styles/motion.css')).toContain('.motion-stagger > :nth-child(-n+10)');
  });
});
