import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { LinkedSubRows, LinkedToggle } from './LinkedSubRows';

/**
 * R3-36: the "N linked" button of a register row and the sub-rows it opens. The related-records reader is mocked;
 * the screen wiring (the option switch and the row) is covered in registerLinkedSubRows.test.tsx.
 */
const state = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock('@/api/p4c', () => ({ useRelatedRecords: () => ({ data: state.data }) }));

const GROUPS = [
  { direction: 'outgoing', register_key: 'hlc', items: [{ record_id: 'r2', title: 'HLC-1', state: 'approved' }] },
  { direction: 'incoming', register_key: 'warehouse', items: [{ record_id: 'r3', title: 'DN-2026-0099', state: 'pending' }] },
];

beforeEach(() => { state.data = undefined; });

describe('LinkedToggle', () => {
  it('renders nothing while the reader has no data or no links', () => {
    const { container, rerender } = render(<MemoryRouter><LinkedToggle registerKey="procurement" entityId="e1" open={false} onToggle={() => undefined} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
    state.data = [];
    rerender(<MemoryRouter><LinkedToggle registerKey="procurement" entityId="e1" open={false} onToggle={() => undefined} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the count of the linked records, both directions, and toggles', () => {
    state.data = GROUPS;
    const onToggle = vi.fn();
    render(<MemoryRouter><LinkedToggle registerKey="procurement" entityId="e1" open={false} onToggle={onToggle} /></MemoryRouter>);
    const btn = screen.getByTestId('reg-linked-e1');
    expect(btn).toHaveTextContent('2');
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe('LinkedSubRows', () => {
  it('lists each linked record with its direction, register, title link and state', () => {
    state.data = GROUPS;
    render(<MemoryRouter><LinkedSubRows registerKey="procurement" entityId="e1" /></MemoryRouter>);
    const box = screen.getByTestId('reg-subrows-e1');
    expect(screen.getByRole('link', { name: 'HLC-1' })).toHaveAttribute('href', '/registers/hlc?record=r2');
    expect(screen.getByRole('link', { name: 'DN-2026-0099' })).toHaveAttribute('href', '/registers/warehouse?record=r3');
    expect(box).toHaveTextContent('Approved');
    expect(box).toHaveTextContent('pending');
  });
});
