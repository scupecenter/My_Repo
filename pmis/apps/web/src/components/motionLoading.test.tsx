import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LoadingSkeleton } from './States';

describe('MO-2 loading skeletons', () => {
  it.each(['rows', 'table', 'cards', 'form'] as const)('draws the %s shape', (shape) => {
    render(<LoadingSkeleton shape={shape} />);
    expect(screen.getByTestId('state-loading')).toHaveAttribute('data-shape', shape);
  });
});
