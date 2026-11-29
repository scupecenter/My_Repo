import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { EntityRelated } from './EntityRelated';

const state = vi.hoisted(() => ({ data: undefined as unknown, isError: false }));
vi.mock('@/api/entityRelated', () => ({ useEntityRelated: () => state }));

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
});
