import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { SiteGraph } from './SiteGraph';
import { TaskDelay } from './TaskDelay';

const st = vi.hoisted(() => ({ g: { data: undefined as unknown, isLoading: false, isError: false }, d: { data: undefined as unknown, isLoading: false, isError: false } }));
vi.mock('@/api/p4c', () => ({ useSiteGraph: () => st.g, useTaskDelay: () => st.d }));

describe('SiteGraph and TaskDelay (L-A6)', () => {
  it('the graph lists shared companies and orders only after it is opened', () => {
    st.g.data = { site_id: 's', companies: [{ company_id: 'c1', name: 'Acme', sites: [{ site_id: 's2', site_code: 'BNG-2', count: 3 }] }], orders: [{ order_no: 'PO-9', sites: [{ site_id: 's3', site_code: 'ZAW-1', count: 1 }] }] };
    render(<MemoryRouter><SiteGraph siteId="s" /></MemoryRouter>);
    expect(screen.queryByTestId('site-graph-companies')).toBeNull();
    fireEvent.click(screen.getByTestId('site-graph-open'));
    expect(screen.getByTestId('site-graph-companies')).toHaveTextContent('BNG-2 (3)');
    expect(screen.getByTestId('site-graph-orders')).toHaveTextContent('PO-9');
  });
  it('the delay view lists later tasks and says when nothing depends on the task', () => {
    st.d.data = { task_id: 't', site_id: 's', state: 'open', later_tasks: [{ id: 't2', code: 'B2', name: 'Next', state: 'open', depth: 1, href: '/sites/s?task=t2' }], related: [] };
    const r = render(<MemoryRouter><TaskDelay taskId="t" /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('task-delay-open'));
    expect(screen.getByRole('link', { name: 'B2' })).toHaveAttribute('href', '/sites/s?task=t2');
    r.unmount();
    st.d.data = { task_id: 't', site_id: 's', state: 'open', later_tasks: [], related: [] };
    render(<MemoryRouter><TaskDelay taskId="t" /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('task-delay-open'));
    expect(screen.getByTestId('task-delay-empty')).toBeTruthy();
  });
});
