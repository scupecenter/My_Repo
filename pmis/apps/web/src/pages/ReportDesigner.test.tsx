import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ReportDesignerPage } from './ReportDesigner';
import type { DesignerSettings, DesignerTemplate, ReportDesign, ReportDesignsResponse } from '@/api/reportDesigner';

/**
 * Report layout designer as a settings panel (C1-5, 10280): elements are placed by numbered grid rows and columns
 * and moved with up/down buttons — no drag-and-drop anywhere. The API module is mocked: the panel's behaviour is
 * what is tested here; the database functions are tested by the API test.
 */
const saved = vi.fn();
vi.mock('@/api/reportDesigner', () => ({
  useReportDesigns: () => ({ data: { report_key: 'register-permits_hse', designer: { version: 1, enabled: true, enabled_roles: [], default_template: 'executive-cover', templates: [{ key: 'executive-cover', name_en: 'Executive cover', name_ar: 'غلاف تنفيذي', elements: [{ kind: 'header', grid_row: 1, grid_col: 1, col_span: 12, row_span: 1, z_index: 0, text: '' }] }] }, shared: null, mine: { id: 'd1', report_key: 'register-permits_hse', version: 2, elements: [{ kind: 'table', grid_row: 2, grid_col: 1, col_span: 12, row_span: 6, z_index: 0, source: 'permits_hse' }], print_layout: { page: 'A4', orientation: 'portrait', margins_mm: 15 }, shared: false, updated_at: null } }, isLoading: false }),
  useSaveReportDesign: () => ({ mutate: (body: unknown, opts: { onSuccess?: () => void }) => { saved(body); opts.onSuccess?.(); }, isPending: false }),
  useDeleteReportDesign: () => ({ mutate: () => undefined, isPending: false }),
  useDesignerSettings: () => ({ data: { version: 1, enabled: true, enabled_roles: [], default_template: 'executive-cover', templates: [{ key: 'executive-cover', name_en: 'Executive cover', name_ar: 'غلاف تنفيذي', elements: [{ kind: 'header', grid_row: 1, grid_col: 1, col_span: 12, row_span: 1, z_index: 0, text: '' }] }] }, isLoading: false }),
  useSetDesignerSettings: () => ({ mutate: () => undefined, isPending: false }),
}));

const page = () => renderApp(<Routes><Route path="/reports/designer/:reportKey" element={<ReportDesignerPage />} /></Routes>, { route: '/reports/designer/register-permits_hse' });

describe('Report designer settings panel', () => {
  it('lists the elements with their grid position, moves one up and down with buttons, and saves', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('report-designer-list');
    expect(screen.getByTestId('report-designer-pos-0')).toHaveTextContent('2');
    fireEvent.change(screen.getByTestId('report-designer-kind'), { target: { value: 'text' } });
    fireEvent.click(screen.getByTestId('report-designer-add'));
    expect(screen.getByTestId('report-designer-list').children.length).toBe(2);
    fireEvent.click(screen.getByTestId('report-designer-down-0'));
    fireEvent.click(screen.getByTestId('report-designer-up-1'));
    fireEvent.click(screen.getByTestId('report-designer-save'));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    const body = saved.mock.calls[0][0] as { elements: { kind: string }[]; print_layout: { page: string } };
    expect(body.elements.map((e) => e.kind)).toEqual(['table', 'text']);
    expect(body.print_layout.page).toBe('A4');
    expect(body.elements[0]).not.toHaveProperty('x');
  });

  it('applies the executive-cover template and keeps the A4 print layout', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('report-designer-list');
    fireEvent.change(screen.getByTestId('report-designer-template'), { target: { value: 'executive-cover' } });
    await waitFor(() => expect(screen.getByTestId('report-designer-pos-0')).toHaveTextContent(/Row 1, column 1/));
    expect(screen.getByTestId('report-designer-page')).toHaveValue('A4');
  });

  it('keeps the designer API types aligned with the panel payload', () => {
    const template: DesignerTemplate = { key: 'executive-cover', name_en: 'Executive cover', name_ar: 'غلاف تنفيذي', elements: [{ kind: 'header' }] };
    const settings: DesignerSettings = { version: 1, enabled: true, enabled_roles: [], default_template: template.key, templates: [template], updated_at: null, updated_by: null };
    const design: ReportDesign = { id: 'd1', report_key: 'register-permits_hse', version: 2, elements: template.elements, print_layout: { page: 'A4' }, shared: false, updated_at: null };
    const response: ReportDesignsResponse = { report_key: design.report_key, designer: settings, shared: null, mine: design };
    expect(response.designer.templates[0].key).toBe('executive-cover');
    expect(response.mine?.elements[0].kind).toBe('header');
  });
});
