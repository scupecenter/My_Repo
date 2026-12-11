import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';

const applyMock = vi.fn();
const previewMock = vi.fn();
vi.mock('@/api/reportLayouts', () => ({
  useLayoutTemplates: () => ({
    data: [
      { key: 'narrow_table', name_en: 'Narrow table', kind: 'narrow_table', definition: { density: 'compact', show_totals: true, print: { page_size: 'A4', orientation: 'portrait', simplified: false } }, scope: 'shared', is_default: true, version: 1, archived: false },
      { key: 'cards', name_en: 'Cards', kind: 'cards', definition: { density: 'comfortable', show_totals: false, print: { page_size: 'A4', orientation: 'portrait', simplified: false } }, scope: 'shared', is_default: false, version: 1, archived: false },
    ],
  }),
  useLayoutChoice: () => ({ data: { report_key: 'r1', template_key: 'narrow_table', template: null, overrides: {}, updated_at: null } }),
  useApplyLayoutTemplate: () => ({ mutate: applyMock, isPending: false }),
  useSaveLayoutTemplate: () => ({ mutate: vi.fn(), isPending: false }),
  usePrintPreview: () => ({ mutate: previewMock, isPending: false, data: undefined }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));

import { ReportLayoutTemplates, templateMiniPreview } from './ReportLayoutTemplates';

describe('templateMiniPreview', () => {
  it('describes each template before applying', () => {
    expect(templateMiniPreview('narrow_table')).toMatch(/totals row/);
    expect(templateMiniPreview('cards')).toMatch(/card per row/);
    expect(templateMiniPreview('chart')).toMatch(/main chart/);
  });
});

describe('ReportLayoutTemplates', () => {
  beforeEach(() => { applyMock.mockReset(); previewMock.mockReset(); });

  it('shows the mini previews and applies a template with a reason', async () => {
    applyMock.mockImplementation((_b: unknown, opts: { onSuccess: () => void }) => opts.onSuccess());
    render(<ReportLayoutTemplates reportKey="r1" title="T" columns={['site']} rows={[{ site: 'A' }]} />);
    expect(screen.getByTestId('layout-current')).toHaveTextContent('narrow_table');
    expect(screen.getByTestId('layout-mini-cards')).toHaveTextContent('card per row');
    fireEvent.click(screen.getByTestId('layout-apply-cards'));
    expect(applyMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('layout-reason'), { target: { value: 'cards read better' } });
    fireEvent.click(screen.getByTestId('layout-apply-cards'));
    await waitFor(() => expect(applyMock).toHaveBeenCalledTimes(1));
    expect((applyMock.mock.calls[0][0] as { template_key: string }).template_key).toBe('cards');
  });

  it('asks for a print preview of the current template', () => {
    render(<ReportLayoutTemplates reportKey="r1" title="T" columns={['site']} rows={[{ site: 'A' }]} />);
    fireEvent.click(screen.getByTestId('layout-preview'));
    expect(previewMock).toHaveBeenCalledTimes(1);
    expect((previewMock.mock.calls[0][0] as { template_key: string }).template_key).toBe('narrow_table');
  });
});
