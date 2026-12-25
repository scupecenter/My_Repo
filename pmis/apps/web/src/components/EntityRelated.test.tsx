import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { EntityImpactView, EntityRelated, EntityRelatedButton } from './EntityRelated';

const state = vi.hoisted(() => ({ data: undefined as unknown, isError: false }));
const impact = vi.hoisted(() => ({ crossControl: undefined as unknown }));
const completeCard = { baseline: [{ title: 'Baseline A' }], risk: [{ title: 'Risk B' }], allocation: [{ title: 'Allocation C' }], change: [{ title: 'Change D' }], sources: { baseline: { state: 'present', nodes: [{ title: 'Baseline A' }] }, risk: { state: 'present', nodes: [{ title: 'Risk B' }] }, allocation: { state: 'present', nodes: [{ title: 'Allocation C' }] } }, missing_sources: [], counts: { baseline: 1, risk: 1, allocation: 1, change: 1, total: 4 }, complete: true, truncated: false, approval_required: true, summary: 'Baseline, risk and allocation are affected.' };
vi.mock('@/api/entityRelated', () => ({ useEntityRelated: () => state, useEntityImpact: () => ({ data: { paths: [{ depth: 1, nodes: [{ key: 'a', title: 'Site' }, { key: 'b', title: 'Task A' }] }], link_triggers: [{ id: 't1', register_key: 'procurement', source_field: 'due_date', target_register: 'warehouse', target_field: 'need_date', enabled: true }], automation_flows: [{ id: 'f1', code: 'notify-warehouse', enabled: true, action_types: ['notify'] }], cross_control: impact.crossControl ?? completeCard, trace: [], truncated: false }, isLoading: false, isError: false }) }));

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

describe('EntityImpactView', () => {
  it('shows paths, affected triggers and flows before editing', () => {
    render(<MemoryRouter><EntityImpactView kind="site" id="s1" /></MemoryRouter>);
    expect(screen.getByTestId('entity-impact-paths')).toHaveTextContent('Task A');
    expect(screen.getByTestId('entity-impact-triggers')).toHaveTextContent('procurement.due_date');
    expect(screen.getByTestId('entity-impact-flows')).toHaveTextContent('notify-warehouse');
    expect(screen.getByTestId('entity-impact-depth')).toBeInTheDocument();
    expect(screen.getByTestId('cross-control-card')).toHaveTextContent('Baseline A');
    expect(screen.getByTestId('cross-control-card')).toHaveTextContent('Risk B');
    expect(screen.getByTestId('cross-control-card')).toHaveTextContent('Allocation C');
    expect(screen.getByTestId('cross-control-card')).toHaveTextContent('Change D');
    expect(screen.getByTestId('cross-control-card')).toHaveTextContent(/Approval required:/);
    expect(screen.queryByTestId('cross-control-incomplete')).toBeNull();
  });
  it('names a missing Cross-Control source explicitly, never a silent dash (item 30)', () => {
    impact.crossControl = { ...completeCard, risk: [], allocation: [],
      sources: { baseline: { state: 'present', nodes: [{ title: 'Baseline A' }] }, risk: { state: 'missing', nodes: [] }, allocation: { state: 'missing', nodes: [] } },
      missing_sources: ['risk', 'allocation'], counts: { baseline: 1, risk: 0, allocation: 0, change: 1, total: 2 },
      complete: false, summary: 'Baseline 1, risk 0, allocation 0; missing source(s): risk, allocation; approval required before Change Request approval.' };
    try {
      render(<MemoryRouter><EntityImpactView kind="site" id="s1" /></MemoryRouter>);
      expect(screen.getByTestId('cross-control-incomplete')).toHaveTextContent('risk, allocation');
      expect(screen.getByTestId('cross-control-risk')).toHaveTextContent('missing source');
      expect(screen.getByTestId('cross-control-allocation')).toHaveTextContent('missing source');
      expect(screen.getByTestId('cross-control-baseline')).toHaveTextContent('Baseline A');
    } finally { impact.crossControl = undefined; }
  });
});
