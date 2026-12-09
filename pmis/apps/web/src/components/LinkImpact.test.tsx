import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { LinkImpact } from './LinkImpact';

const state = vi.hoisted(() => ({ data: undefined as unknown, isLoading: false, isError: false }));
vi.mock('@/api/p4c', () => ({ useLinkImpact: () => state }));

describe('LinkImpact (L-A6)', () => {
  it('groups the reached records by step and flags a spread to another site', () => {
    state.data = {
      register_key: 'procurement', entity_id: 'a', direction: 'from', depth: 3, truncated: false, site_id: 's1', crosses_site: true,
      sites: [{ site_id: 's1', site_code: 'TRP-1', count: 1 }, { site_id: 's2', site_code: 'BNG-2', count: 1 }],
      nodes: [
        { register_key: 'warehouse', entity_id: 'b', record_id: 'rb', title: 'WH-1', state: 'approved', site_id: 's1', depth: 1, via_field: 'f', parent_entity_id: 'a' },
        { register_key: 'issues', entity_id: 'c', record_id: 'rc', title: 'IS-9', state: 'approved', site_id: 's2', depth: 2, via_field: 'g', parent_entity_id: 'b' },
      ],
    };
    render(<MemoryRouter><LinkImpact registerKey="procurement" entityId="a" /></MemoryRouter>);
    expect(screen.queryByTestId('impact-result')).toBeNull();
    fireEvent.click(screen.getByTestId('impact-from'));
    expect(screen.getByTestId('impact-cross-site')).toBeInTheDocument();
    expect(screen.getByTestId('impact-step-1')).toHaveTextContent('WH-1');
    expect(screen.getByTestId('impact-step-2')).toHaveTextContent('BNG-2');
    expect(screen.queryByTestId('impact-step-3')).toBeNull();
  });
});
