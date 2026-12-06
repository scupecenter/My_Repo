import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { EntityRelated, EntityRelatedButton } from './EntityRelated';

const state = vi.hoisted(() => ({ data: undefined as unknown, isError: false }));
vi.mock('@/api/entityRelated', () => ({ useEntityRelated: () => state, useEntityRelatedGroup: () => ({ data: undefined, isLoading: false, isError: false }) }));

const r = () => render(<MemoryRouter><EntityRelated kind="site" id="s1" /></MemoryRouter>);

describe('EntityRelated', () => {
  it('shows nothing when there is nothing linked or the call failed', () => {
    state.data = []; state.isError = false;
    expect(r().container).toBeEmptyDOMElement();
    state.data = [{ group: 'task', register_key: null, count: 1, truncated: false, items: [] }]; state.isError = true;
    expect(r().container.querySelector('[data-testid="entity-related-site"]')).toBeNull();
  });
  it('lists each group with its count and links the items', () => {
    state.isError = false;
    state.data = [
      { group: 'task', register_key: null, count: 7, truncated: true, items: [{ id: 't1', title: 'A1 Survey', state: 'open', href: '/sites/s1?task=t1' }] },
      { group: 'register', register_key: 'procurement', count: 1, truncated: false, items: [{ id: 'e1', title: 'PR-12', state: 'approved', href: '/registers/procurement?record=e1' }] },
    ];
    r();
    expect(screen.getByTestId('entity-related-group-task')).toHaveTextContent('(7+)');
    expect(screen.getByRole('link', { name: 'A1 Survey' })).toHaveAttribute('href', '/sites/s1?task=t1');
    expect(screen.getByRole('link', { name: 'PR-12' })).toHaveAttribute('href', '/registers/procurement?record=e1');
  });
  it('a row button reads nothing until it is opened, then lists the groups or says nothing is linked', () => {
    state.isError = false; state.data = [];
    render(<MemoryRouter><EntityRelatedButton kind="snag" id="n1" testid="rel-btn" /></MemoryRouter>);
    expect(screen.queryByTestId('rel-btn-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('rel-btn'));
    expect(screen.getByTestId('entity-related-empty')).toBeInTheDocument();
  });
});

describe('EntityRelated show all (L-A2)', () => {
  it('shows a Show all button only on a group with more rows than listed', () => {
    state.isError = false;
    state.data = [
      { group: 'task', register_key: null, count: 7, truncated: false, items: [{ id: 't1', title: 'A1', state: null, href: null }] },
      { group: 'snag', register_key: null, count: 1, truncated: false, items: [{ id: 's1', title: 'S1', state: null, href: null }] },
    ];
    r();
    expect(screen.getByTestId('entity-related-all-task')).toBeInTheDocument();
    expect(screen.queryByTestId('entity-related-all-snag')).toBeNull();
  });
});
