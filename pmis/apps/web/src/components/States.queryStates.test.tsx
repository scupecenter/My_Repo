import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { QueryStates, type QueryLike } from './States';

const q = (over: Partial<QueryLike>): QueryLike => ({ data: undefined, isError: false, error: null, refetch: vi.fn(), ...over });

describe('QueryStates loading / error / empty / content gate', () => {
  it('shows loading while a read has no data, never the empty state', () => {
    render(<QueryStates queries={[q({})]} isEmpty emptyTitle="Nothing" testid="qs"><p>rows</p></QueryStates>);
    expect(screen.getByTestId('qs-loading')).toBeTruthy();
    expect(screen.queryByTestId('qs-empty')).toBeNull();
  });

  it('shows the error with retry on a failed read', () => {
    render(<QueryStates queries={[q({ isError: true, error: new Error('down') })]} isEmpty={false} emptyTitle="Nothing" testid="qs"><p>rows</p></QueryStates>);
    expect(screen.getByTestId('qs-error')).toBeTruthy();
    expect(screen.getByTestId('qs-error-retry')).toBeTruthy();
  });

  it('shows empty only after a successful empty read, then content', () => {
    const { rerender } = render(<QueryStates queries={[q({ data: [] })]} isEmpty emptyTitle="Nothing here" testid="qs"><p>rows</p></QueryStates>);
    expect(screen.getByTestId('qs-empty')).toBeTruthy();
    rerender(<QueryStates queries={[q({ data: [1] })]} isEmpty={false} emptyTitle="Nothing here" testid="qs"><p>rows</p></QueryStates>);
    expect(screen.getByText('rows')).toBeTruthy();
  });
});
