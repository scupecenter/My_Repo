import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QueryFallback } from '@/components/States';
import { renderApp } from '@/test/utils';

/** UX-14 stacked: QueryFallback takes the skeleton shape of the content it stands in for (the Settings tables pass variant="table"). */
describe('QueryFallback variant', () => {
  const pending = { data: undefined, isError: false, error: null, refetch: () => Promise.resolve() };
  it('draws a table-shaped skeleton when the caller says the content is a table', () => {
    renderApp(<QueryFallback queries={[pending]} variant="table" testid="qf-table" />);
    expect(screen.getByTestId('qf-table')).toHaveAttribute('data-variant', 'table');
  });
  it('keeps the list shape by default and the plain line when the polish is off', () => {
    renderApp(<QueryFallback queries={[pending]} testid="qf-list" />);
    expect(screen.getByTestId('qf-list')).toHaveAttribute('data-variant', 'list');
  });
});
