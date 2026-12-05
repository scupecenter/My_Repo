import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StandardTable } from './StandardTable';

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, name: `Row ${i + 1}` }));
const table = (n: number) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><StandardTable screen="test-virtual" testid="std" cols={[{ id: 'name', label: 'Name', w: 200, cell: (r: { id: string; name: string }) => r.name, text: (r) => r.name }]}
    rows={rows(n)} rowId={(r) => r.id} exportName="test" /></QueryClientProvider>,
);

/** N-022: a long table renders only the rows near the viewport; a short one renders every row as before. */
describe('StandardTable windowing', () => {
  it('renders every row of a short table and no spacer', () => {
    table(40);
    expect(document.querySelectorAll('[data-testid^="std-row-"]').length).toBe(40);
    expect(screen.queryByTestId('std-table-pad-bottom')).toBeNull();
  });
  it('renders a window of a long table and moves the window on scroll', () => {
    table(1000);
    expect(document.querySelectorAll('[data-testid^="std-row-"]').length).toBeLessThan(100);
    expect(screen.getByTestId('std-row-r1')).toBeInTheDocument();
    expect(screen.getByTestId('std-table-pad-bottom')).toBeInTheDocument();
    fireEvent.scroll(screen.getByTestId('std-body'), { target: { scrollTop: 20000 } });
    expect(screen.queryByTestId('std-row-r1')).toBeNull();
    expect(screen.getByTestId('std-row-r520')).toBeInTheDocument();
    expect(screen.getByTestId('std-table-pad-top')).toBeInTheDocument();
  });
});
