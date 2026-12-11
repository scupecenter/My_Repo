import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import type { RegisterRecord } from '@/api/types';
import { RegisterGrid } from './RegisterGrid';

const recs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, state: 'draft', data: { n: i + 1 } }) as unknown as RegisterRecord);

/**
 * C3-6: the grid's measured performance on 10,000 rows — the virtual window keeps the DOM bounded, the row numbers stay
 * right, and the window follows the scroll. The render-time bound is generous (jsdom, not a browser); the DOM bound is the real gate.
 */
describe('RegisterGrid performance on 10,000 rows', () => {
  it('renders 10,000 rows with a bounded DOM and moves the window on scroll', () => {
    const t0 = performance.now();
    render(
      <RegisterGrid
        columns={[{ id: 'f:n', label: 'N', type: 'number' }]}
        rows={recs(10_000)}
        cell={(_c, r) => String((r.data as Record<string, unknown>).n ?? '')}
        cellText={(_c, r) => String((r.data as Record<string, unknown>).n ?? '')}
        rangeEdit
        onOpen={() => undefined}
      />,
    );
    const renderMs = performance.now() - t0;
    const domRows = document.querySelectorAll('[data-testid^="reg-grid-row-"]').length;
    expect(domRows).toBeLessThan(100);
    expect(domRows).toBeGreaterThan(0);
    expect(screen.getByTestId('reg-grid-row-r1')).toBeInTheDocument();
    expect(screen.getByTestId('register-grid-pad-bottom')).toBeInTheDocument();
    expect(screen.getByTestId('register-grid-loaded').textContent).toMatch(/10,?000/);
    fireEvent.scroll(screen.getByTestId('register-grid'), { target: { scrollTop: 200_000 } });
    expect(screen.queryByTestId('reg-grid-row-r1')).toBeNull();
    expect(screen.getByTestId('reg-grid-row-r5010')).toBeInTheDocument();
    expect(renderMs).toBeLessThan(5000);
  });
});
