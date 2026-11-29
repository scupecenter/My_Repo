import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { EntityPage } from './EntityPage';

const state = vi.hoisted(() => ({ data: undefined as unknown, isError: false, isPending: false }));
vi.mock('@/api/entityPage', () => ({ useEntityPage: () => state }));

const r = () => render(<MemoryRouter initialEntries={['/entities/register_record/e1']}><Routes><Route path="/entities/:kind/:id" element={<EntityPage />} /></Routes></MemoryRouter>);

describe('EntityPage', () => {
  it('shows the record, its link groups with open counts, the related groups and the hidden count', () => {
    state.data = {
      kind: 'register_record', id: 'e1', kind_name_en: 'Register record', kind_name_ar: null, label: 'PR-001', state: 'approved', href: '/registers/procurement?record=e1', link_total: 2, hidden: 1,
      link_groups: [{ kind: 'register_record', register_key: 'invoices', count: 2, open: 1, overdue: 1, last_activity: '2026-11-20T10:00:00Z', items: [
        { link_type: 'register_field', link_name_en: 'x', direction: 'in', id: 'a', label: 'INV-1', state: 'entry', href: '/registers/invoices?record=a' },
        { link_type: 'register_field', link_name_en: 'x', direction: 'in', id: 'b', label: 'INV-2', state: 'approved', href: null }] }],
      related: [{ group: 'task', register_key: null, count: 1, truncated: false, open: null, overdue: null, last_activity: null, items: [{ id: 't', title: 'Task 1', state: 'open', href: '/sites/s?task=t' }] }],
    };
    r();
    expect(screen.getByTestId('entity-page-title').textContent).toBe('PR-001');
    expect(screen.getByTestId('entity-page-link-group-register_record-invoices').textContent).toContain('1 open');
    expect(screen.getByTestId('entity-page-overdue').textContent).toContain('1 overdue');
    expect(screen.getByTestId('entity-page-link-group-register_record-invoices').textContent).toContain('last change');
    expect(screen.getByText('INV-1').closest('a')).not.toBeNull();
    expect(screen.getByTestId('entity-page-related').textContent).toContain('Task 1');
    expect(screen.getByTestId('entity-page-hidden')).toBeInTheDocument();
  });
  it('says so when nothing is linked', () => {
    state.data = { kind: 'site', id: 's', kind_name_en: 'Site', kind_name_ar: null, label: 'S-1', state: null, href: null, link_total: 0, hidden: 0, link_groups: [], related: [] };
    r();
    expect(screen.getByText('No linked records.')).toBeInTheDocument();
  });
});
