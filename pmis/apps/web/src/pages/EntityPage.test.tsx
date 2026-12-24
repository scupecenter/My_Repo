import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { EntityPage } from './EntityPage';

const state = vi.hoisted(() => ({ data: undefined as unknown, isError: false, isPending: false }));
vi.mock('@/api/entityPage', () => ({
  useEntityPage: () => state,
  useCreateManualLink: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
  useDeleteManualLink: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
}));

const r = () => render(<MemoryRouter initialEntries={['/entities/register_record/e1']}><Routes><Route path="/entities/:kind/:id" element={<EntityPage />} /></Routes></MemoryRouter>);

describe('EntityPage', () => {
  it('shows the record, its link groups with open counts, the related groups and the hidden count', () => {
    state.data = {
      kind: 'register_record', id: 'e1', kind_name_en: 'Register record', kind_name_ar: null, label: 'PR-001', state: 'approved', href: '/registers/procurement?record=e1', link_total: 2, hidden: 1,
      manual_links: { enabled: true, allow_delete: true },
      link_groups: [{ kind: 'register_record', register_key: 'invoices', count: 2, items: [
        { link_type: 'register_field', link_name_en: 'x', direction: 'in', id: 'a', label: 'INV-1', state: 'entry', href: '/registers/invoices?record=a', source: 'derived' },
        { link_type: 'manual', link_name_en: 'Manual link', direction: 'out', id: 'b', label: 'INV-2', state: 'approved', href: null, source: 'manual', manual_link_id: 'ml1', can_delete: true }] }],
      related: [{ group: 'task', register_key: null, count: 1, truncated: false, items: [{ id: 't', title: 'Task 1', state: 'open', href: '/sites/s?task=t' }] }],
    };
    r();
    expect(screen.getByTestId('entity-page-title').textContent).toBe('PR-001');
    expect(screen.getByTestId('entity-page-link-group-register_record-invoices').textContent).toContain('1 open');
    expect(screen.getByText('INV-1').closest('a')).not.toBeNull();
    expect(screen.getByTestId('entity-page-related').textContent).toContain('Task 1');
    expect(screen.getByTestId('entity-page-hidden')).toBeInTheDocument();
    // 9919: the manual link is badged, deletable, and the add form is offered
    expect(screen.getByTestId('entity-page-manual-badge')).toBeInTheDocument();
    expect(screen.getByTestId('entity-page-manual-delete-ml1')).toBeInTheDocument();
    expect(screen.getByTestId('entity-page-manual-form')).toBeInTheDocument();
    expect(screen.getByTestId('entity-page-manual-submit')).toBeDisabled();
  });
  it('says so when nothing is linked', () => {
    state.data = { kind: 'site', id: 's', kind_name_en: 'Site', kind_name_ar: null, label: 'S-1', state: null, href: null, link_total: 0, hidden: 0, link_groups: [], related: [] };
    r();
    expect(screen.getByText('No linked records.')).toBeInTheDocument();
  });
});
