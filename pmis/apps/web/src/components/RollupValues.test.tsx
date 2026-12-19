import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { RollupValues } from './RollupValues';

describe('RollupValues', () => {
  it('shows a value with its time, marks a withheld one and ignores derived values that are not roll-ups', () => {
    render(<RollupValues derived={{ a: { rollup: true, name_en: 'Linked count', value: 4, computed_at: '2026-11-29T10:00:00Z' }, b: { rollup: true, name_en: 'Total', withheld: true }, c: { id: '1', name: 'Company' } }} />);
    expect(screen.getByTestId('rollup-a').textContent).toContain('4');
    expect(screen.getByTestId('rollup-b').textContent).not.toMatch(/\d/);
    expect(screen.queryByTestId('rollup-c')).toBeNull();
  });
  it('renders nothing without roll-ups', () => {
    const { container } = render(<RollupValues derived={{ c: { id: '1' } }} />);
    expect(container.firstChild).toBeNull();
  });
});
