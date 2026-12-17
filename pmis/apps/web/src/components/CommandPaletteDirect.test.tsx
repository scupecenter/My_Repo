import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { CommandPalette } from './CommandPalette';

const nav = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => nav }));
vi.mock('@/api/search', async (orig) => ({
  ...(await orig<typeof import('@/api/search')>()),
  useGlobalSearch: () => ({ data: { q: 'INV-77', groups: [], direct: { title: 'INV-77', href: '/registers/invoices?record=r1' } }, isFetching: false, isError: false }),
  useSiteIdLookup: () => ({ data: undefined, isFetching: false }),
}));

describe('CommandPalette direct open (L-A3)', () => {
  it('lists the exact record first and Enter opens it', () => {
    render(<MemoryRouter><CommandPalette open onOpenChange={() => undefined} items={[]} /></MemoryRouter>);
    const input = screen.getByTestId('palette-input');
    fireEvent.change(input, { target: { value: 'INV-77' } });
    expect(screen.getByTestId('palette-direct')).toHaveTextContent('INV-77');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(nav).toHaveBeenCalledWith('/registers/invoices?record=r1');
  });
});
