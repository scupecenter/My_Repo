import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { RegisterRecord } from '@/api/types';
import { RegisterGrid } from './RegisterGrid';

vi.mock('@/lib/downloadGate', () => ({ useDownloadGate: () => ({ exportLocked: false, note: () => '' }) }));

const recs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, state: 'draft' }) as unknown as RegisterRecord);
const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const grid = (n: number) =>
  render(
    <QueryClientProvider client={qc()}>
      <MemoryRouter>
        <RegisterGrid columns={[{ id: 'a', label: 'A' }]} rows={recs(n)} cell={(_c, r) => r.id} onOpen={() => undefined} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => { localStorage.clear(); });

/** N-022: a long register renders only the rows near the viewport; a short one renders every row as before. */
describe('RegisterGrid windowing', () => {
  it('renders every row of a short register and no spacer', () => {
    grid(40);
    expect(document.querySelectorAll('[data-testid^="reg-grid-row-"]').length).toBe(40);
    expect(screen.queryByTestId('register-grid-pad-bottom')).toBeNull();
  });
  it('renders a window of a long register, keeps the row numbers, and moves the window on scroll', () => {
    grid(1000);
    const first = document.querySelectorAll('[data-testid^="reg-grid-row-"]');
    expect(first.length).toBeLessThan(100);
    expect(screen.getByTestId('reg-grid-row-r1')).toBeInTheDocument();
    expect(screen.getByTestId('register-grid-pad-bottom')).toBeInTheDocument();
    fireEvent.scroll(screen.getByTestId('register-grid'), { target: { scrollTop: 20000 } });
    expect(screen.queryByTestId('reg-grid-row-r1')).toBeNull();
    expect(screen.getByTestId('reg-grid-row-r520')).toBeInTheDocument();
    expect(screen.getByTestId('register-grid-pad-top')).toBeInTheDocument();
    const row = screen.getByTestId('reg-grid-row-r520');
    expect(row.querySelector('[data-testid="reg-grid-no"]')?.textContent).toBe('520');
  });
});
