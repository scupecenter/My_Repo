import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { DocumentListItem } from '@/api/documents';
import { DocumentsListDetail } from './DocumentsListDetail';

vi.mock('@/api/uiFeatures', () => ({ useUiFeatures: () => ({ list_detail: { width: 'medium', open_first: false } }) }));
vi.mock('@/api/documents', async (orig) => ({ ...(await orig() as object), downloadDocument: vi.fn(() => Promise.resolve()) }));

const row = (id: string, code: string, status: string): DocumentListItem =>
  ({ site_code: 'S1', stage_code: 'te', task_code: code, doc_code: 'A2', doc_name_en: `Doc ${code}`, slot_status: status,
     file: { id, original_name: `f-${code}.pdf`, download_name: `f-${code}.pdf`, version: 1, is_current: true, uploaded_at: '2026-12-01T10:00:00Z', uploaded_by: { display_name: 'Mona' } } }) as unknown as DocumentListItem;

describe('DocumentsListDetail (V-3 documents)', () => {
  it('lists the rows and opens the chosen file pane with its details and download', () => {
    render(<MemoryRouter><DocumentsListDetail rows={[row('f1', 'T-1', 'approved'), row('f2', 'T-2', 'in_review')]} /></MemoryRouter>);
    const list = screen.getByTestId('docs-ld-list');
    expect(screen.queryByTestId('docs-ld-pane')).toBeNull();
    fireEvent.keyDown(list, { key: 'j' });
    expect(screen.getByTestId('docs-ld-detail').textContent).toContain('Doc T-1');
    expect(screen.getByTestId('docs-ld-detail').textContent).toContain('Mona');
    expect(screen.getByTestId('docs-ld-dl-f1')).toBeTruthy();
    fireEvent.keyDown(list, { key: 'j' });
    expect(screen.getByTestId('docs-ld-detail').textContent).toContain('Doc T-2');
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByTestId('docs-ld-pane')).toBeNull();
  });
  it('marks a superseded version like the table does', () => {
    const old = row('f3', 'T-3', 'approved');
    (old.file as { is_current: boolean }).is_current = false;
    render(<MemoryRouter><DocumentsListDetail rows={[old]} /></MemoryRouter>);
    fireEvent.keyDown(screen.getByTestId('docs-ld-list'), { key: 'j' });
    expect(screen.getByTestId('docs-ld-superseded-f3')).toBeTruthy();
  });
});
