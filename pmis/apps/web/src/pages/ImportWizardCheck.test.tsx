import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { ImportWizardAnalysis } from '@/api/importWizard';

const analyse = vi.fn();
const download = vi.fn();
let result: ImportWizardAnalysis | undefined;
vi.mock('@/api/importWizard', () => ({
  useImportWizardSettings: () => ({ auto_map: true, cleanup: true, match_lists: true }),
  useWizardAnalyse: () => ({ mutate: analyse, data: result, isPending: false, isError: false, error: null, reset: vi.fn() }),
  useWizardFile: () => ({ mutate: download, isPending: false, isError: false, error: null }),
}));
import { ImportWizardCheck } from './ImportWizardCheck';

const R: ImportWizardAnalysis = {
  template_id: 'TPL-X', sheet: 'Sheet1', header_row: 1, rows: 3, settings: { auto_map: true, cleanup: true, match_lists: true },
  mapping: [{ code: 'a', header: 'Name', source: 0, source_header: 'name ', how: 'similar', score: 0.9 }, { code: 'b', header: 'Date', source: null, source_header: null, how: null, score: 0 }],
  unmapped_source: [{ index: 1, header: 'When' }],
  fixes: [{ kind: 'date', count: 2, examples: [{ kind: 'date', before: '12/03/2026', after: '2026-03-12' }] }],
  unmatched_values: [{ column: 'a', value: 'Fial', count: 1, suggestions: [{ option: 'Fail', score: 0.8 }] }],
};

describe('ImportWizardCheck', () => {
  beforeEach(() => { analyse.mockClear(); download.mockClear(); result = undefined; });

  it('sends the chosen file to be checked', async () => {
    render(<ImportWizardCheck templateId="TPL-X" />);
    const file = new File(['x'], 'mine.xlsx');
    await userEvent.setup().upload(screen.getByTestId('wiz-file'), file);
    await userEvent.setup().click(screen.getByTestId('wiz-analyse'));
    expect(analyse).toHaveBeenCalledWith({ templateId: 'TPL-X', file, mapping: undefined });
  });

  it('shows the proposal, lets the person remap a column, and downloads the cleaned file with the fix kinds that are ticked', async () => {
    result = R;
    render(<ImportWizardCheck templateId="TPL-X" />);
    const file = new File(['x'], 'mine.xlsx');
    await userEvent.setup().upload(screen.getByTestId('wiz-file'), file);
    expect(screen.getByTestId('wiz-unused').textContent).toContain('When');
    expect(screen.getByTestId('wiz-unmatched').textContent).toContain('Fail');
    fireEvent.change(screen.getByTestId('wiz-map-b'), { target: { value: '1' } });
    expect(analyse).toHaveBeenLastCalledWith({ templateId: 'TPL-X', file, mapping: { b: 1 } });
    await userEvent.setup().click(screen.getByTestId('wiz-download'));
    expect(download).toHaveBeenCalledWith({ templateId: 'TPL-X', file, mapping: { b: 1 }, fixKinds: ['date'] });
    await userEvent.setup().click(screen.getByTestId('wiz-fix-date'));
    await userEvent.setup().click(screen.getByTestId('wiz-download'));
    expect(download).toHaveBeenLastCalledWith({ templateId: 'TPL-X', file, mapping: { b: 1 }, fixKinds: [] });
  });
});
