import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { PasteCreatePreview } from './PasteCreatePreview';

describe('PasteCreatePreview', () => {
  it('shows the counts, the rows to create and the refused rows, and confirms', () => {
    const onConfirm = vi.fn();
    render(<PasteCreatePreview
      plan={{ updates: [{ rowIndex: 0, recordId: 'r1', data: { title: 'A' } }], creates: [{ rowIndex: 1, data: { title: 'B' }, site_id: null }], rejected: [{ row: 2, reason: 'no_create' }], tooManyCells: false, newRowCount: 1, updateCellCount: 1 }}
      columns={[{ code: 'title', label: 'Title' }]}
      onConfirm={onConfirm} onCancel={() => {}} />);
    expect(screen.getByTestId('paste-create-counts')).toBeTruthy();
    expect(screen.getByTestId('paste-create-row-1').textContent).toContain('B');
    expect(screen.getByTestId('paste-create-rejected-2').textContent).toContain('3');
    screen.getByTestId('paste-create-confirm').click();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
  it('cannot confirm a block over the cell limit', () => {
    render(<PasteCreatePreview
      plan={{ updates: [], creates: [], rejected: [], tooManyCells: true, newRowCount: 0, updateCellCount: 0 }}
      columns={[]} onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByTestId('paste-create-confirm')).toBeDisabled();
    expect(screen.getByTestId('paste-create-too-many')).toBeTruthy();
  });
});
