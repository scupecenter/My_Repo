import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { LoadingSkeleton } from './States';

describe('LoadingSkeleton', () => {
  it('reserves the loaded height of its section when given one', () => {
    render(<LoadingSkeleton rows={3} testid="sk" height={230} />);
    expect(screen.getByTestId('sk').style.minHeight).toBe('230px');
  });
  it('adds no fixed height by default', () => {
    render(<LoadingSkeleton rows={3} testid="sk2" />);
    expect(screen.getByTestId('sk2').style.minHeight).toBe('');
  });
});
