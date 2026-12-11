import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi, type ReactNode } from 'vitest';
import '@/i18n';
import type { RegisterRecord } from '@/api/types';
import { RegisterGrid } from './RegisterGrid';

vi.mock('@/lib/downloadGate', () => ({ useDownloadGate: () => ({ exportLocked: false, note: () => '' }) }));

const rec = (id: string, docs?: RegisterRecord['docs']) => ({ id, state: 'draft', docs }) as unknown as RegisterRecord;
const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const grid = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={qc()}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => { localStorage.clear(); });

describe('RegisterGrid evidence dot', () => {
  it('draws a dot only for the records that need documents, beside the row number', () => {
    grid(<RegisterGrid columns={[{ id: 'a', label: 'A' }]} rows={[rec('r1', { state: 'red', need: 2, approved: 0, pending: 0, missing: 2, rejected: 0, expired: 0 }), rec('r2')]} cell={() => 'x'} onOpen={() => {}} />);
    expect(screen.getByTestId('register-grid-dot-r1')).toHaveAttribute('data-state', 'red');
    expect(screen.queryByTestId('register-grid-dot-r2')).toBeNull();
  });
  it('numbers the rows and keeps the numbers in the frozen first column', () => {
    grid(<RegisterGrid columns={[{ id: 'a', label: 'A' }]} rows={[rec('r1'), rec('r2')]} cell={() => 'x'} onOpen={() => {}} />);
    const nos = screen.getAllByTestId('reg-grid-no').map((el) => el.textContent);
    expect(nos).toEqual(['1', '2']);
  });
});

describe('RegisterGrid on StandardTable', () => {
  it('renders the standard toolbar (search, count, columns, export) for the grid view', () => {
    grid(<RegisterGrid columns={[{ id: 'a', label: 'A' }]} rows={[rec('r1')]} cell={() => 'x'} onOpen={() => {}} />);
    expect(screen.getByTestId('register-grid-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('register-grid-search')).toBeInTheDocument();
    expect(screen.getByTestId('register-grid-export')).toBeInTheDocument();
    expect(screen.getByTestId('register-grid-count')).toBeInTheDocument();
  });
  it('searches the loaded rows', () => {
    const { container } = grid(<RegisterGrid columns={[{ id: 'a', label: 'A' }]} rows={[rec('r1'), rec('r2')]} cell={(_c, r) => r.id} onOpen={() => {}} />);
    expect(container.querySelectorAll('[data-testid^="reg-grid-row-"]').length).toBe(2);
    fireEvent.change(screen.getByTestId('register-grid-search'), { target: { value: 'r2' } });
    expect(container.querySelectorAll('[data-testid^="reg-grid-row-"]').length).toBe(1);
    expect(screen.getByTestId('reg-grid-row-r2')).toBeInTheDocument();
  });
});
