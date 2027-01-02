import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Departments } from './Departments';

/** FR-12 slice 2: Departments on the shared table (rows are role=row, the testid prefix drives -body and -empty). */
describe('Departments on the shared table', () => {
  it('shows one row per department in the table body', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/departments`, () => HttpResponse.json({ items: [
      { id: 'd1', code: 'OPS', name_en: 'Operations', name_ar: 'العمليات', is_active: true, member_count: 0 },
      { id: 'd2', code: 'QA', name_en: 'Quality', name_ar: 'الجودة', is_active: true, member_count: 0 },
    ] })));
    renderApp(<Departments />);
    expect(await screen.findByTestId('dept-row-OPS')).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('dept-row-QA')).toBeInTheDocument();
    expect(screen.getByTestId('dept-body').querySelectorAll('[role=row]').length).toBe(2);
  });

  it('shows the empty state when there are none', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/departments`, () => HttpResponse.json({ items: [] })));
    renderApp(<Departments />);
    expect(await screen.findByTestId('dept-empty')).toBeInTheDocument();
  });
});
