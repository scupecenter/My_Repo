import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { EntityRelated, EntityRelatedButton } from './EntityRelated';

const state = vi.hoisted(() => ({ data: undefined as unknown, isError: false }));
vi.mock('@/api/entityRelated', () => ({ useEntityRelated: () => state }));
const feed = vi.hoisted(() => ({ data: undefined as unknown, isError: false, kinds: [] as string[] }));
vi.mock('@/api/entityFeatures', () => ({ useEntityFeed: (kind: string) => { feed.kinds.push(kind); return feed; } }));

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
  it('adds the Activity tab for a task: steps, comments, links and lock changes, newest first, nothing for other kinds', () => {
    state.isError = false; state.data = [];
    feed.isError = false;
    feed.data = { items: [
      { kind: 'history', at: '2026-12-01T08:00:00Z', id: 'h1', action: 'submit', acted_by: { display_name: 'Sara' } },
      { kind: 'comment', at: '2026-12-01T09:00:00Z', id: 'c1', body: 'Checked on site', author: { display_name: 'Omar' } },
      { kind: 'link', at: '2026-12-01T10:00:00Z', id: 'l1', other_kind: 'register_record' },
      { kind: 'lock', at: '2026-12-01T11:00:00Z', id: 'k1', action: 'locked', reason: 'Audit', by: 'Huda' },
    ], page: { limit: 50, next_cursor: null } };
    feed.kinds = [];
    const { unmount } = render(<MemoryRouter><EntityRelated kind="task" id="t1" /></MemoryRouter>);
    const rows = screen.getAllByTestId(/entity-activity-item-/).map((e) => e.getAttribute('data-testid'));
    expect(rows).toEqual(['entity-activity-item-lock', 'entity-activity-item-link', 'entity-activity-item-comment', 'entity-activity-item-history']);
    expect(screen.getByTestId('entity-activity-item-comment')).toHaveTextContent('Omar');
    expect(screen.getByTestId('entity-activity-item-comment')).toHaveTextContent('Checked on site');
    expect(screen.getByTestId('entity-activity-item-lock')).toHaveTextContent('Locked: Audit');
    expect(feed.kinds).toContain('task');
    unmount();
    feed.kinds = [];
    const other = render(<MemoryRouter><EntityRelated kind="site" id="s1" /></MemoryRouter>);
    expect(feed.kinds).toEqual(['']);
    other.unmount();
    feed.isError = true;
    expect(render(<MemoryRouter><EntityRelated kind="task" id="t1" /></MemoryRouter>).container.querySelector('[data-testid="entity-activity-task"]')).toBeNull();
  });
});
