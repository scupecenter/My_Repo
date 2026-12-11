import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import type { RegisterRecord } from '@/api/types';
import { RegisterGrid } from './RegisterGrid';

const rec = (id: string) => ({ id, state: 'draft', data: { total: 10.5 } }) as unknown as RegisterRecord;

/** C3-7 (0.15.10422): a computed column shows its formula in the header and its cells are marked read-only. */
describe('RegisterGrid computed columns', () => {
  it('shows the formula badge in the header and marks computed cells', () => {
    render(<RegisterGrid columns={[{ id: 'f:qty', label: 'Qty' }, { id: 'f:total', label: 'Total', computed: true, formulaText: 'sum(qty, price)' }]} rows={[rec('r1')]} cell={(cid, r) => String((r.data as Record<string, unknown>)[cid.slice(2)] ?? '')} onOpen={() => {}} />);
    const badge = screen.getByTestId('reg-grid-formula-f:total');
    expect(badge).toHaveAttribute('title', 'sum(qty, price)');
    expect(badge.textContent).toBe('ƒx');
    const cell = screen.getByText('10.5').closest('td');
    expect(cell).toHaveAttribute('data-computed', 'true');
    expect(cell).toHaveAttribute('title', 'sum(qty, price)');
    expect(screen.queryByTestId('reg-grid-formula-f:qty')).toBeNull();
  });
});
