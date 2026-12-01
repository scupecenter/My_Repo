import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { RecordFiles, RecordFilesButton } from './RecordFiles';

const state = vi.hoisted(() => ({ data: undefined as unknown, isError: false, isLoading: false }));
const dl = vi.hoisted(() => vi.fn(() => Promise.resolve('')));
vi.mock('@/api/recordFiles', () => ({ useRecordFiles: () => state, downloadRecordFile: dl }));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));
vi.mock('@/lib/downloadGate', () => ({ useDownloadGate: () => ({ filesLocked: false, note: () => undefined }) }));

const file = (over: Record<string, unknown> = {}) => ({ source: 'snag_photo', id: 'f1', name: 'before.jpg', mime_type: 'image/jpeg', size_bytes: 2_097_152, sha256: 'ab', uploaded_at: '2026-11-30T10:00:00Z', scan_status: 'clean', ...over });

describe('RecordFiles', () => {
  it('shows nothing when the record owns no files and none are hidden, or the call failed', () => {
    state.isError = false; state.data = { kind: 'company', id: 'c1', items: [], hidden: 0 };
    expect(render(<RecordFiles kind="company" id="c1" />).container).toBeEmptyDOMElement();
    state.isError = true;
    expect(render(<RecordFiles kind="company" id="c1" />).container).toBeEmptyDOMElement();
  });
  it('lists each file with source, size and scan state, and counts hidden ones without describing them', () => {
    state.isError = false;
    state.data = { kind: 'snag', id: 'n1', items: [file(), file({ id: 'f2', name: 'bad.pdf', source: 'document_file', scan_status: 'infected', size_bytes: 900 })], hidden: 2 };
    render(<RecordFiles kind="snag" id="n1" />);
    expect(screen.getByTestId('record-file-f1')).toHaveTextContent('before.jpg');
    expect(screen.getByTestId('record-file-f1')).toHaveTextContent('2.0 MB');
    expect(screen.getByTestId('record-file-scan-f2')).toHaveTextContent(/infected/i);
    expect(screen.getByTestId('record-files-hidden')).toHaveTextContent('2');
  });
  it('a row button reads nothing until it is opened, then says nothing is stored when empty', () => {
    state.isError = false; state.data = { kind: 'document', id: 'd1', items: [], hidden: 0 };
    render(<RecordFilesButton kind="document" id="d1" testid="files-btn" />);
    expect(screen.queryByTestId('files-btn-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('files-btn'));
    expect(screen.getByTestId('record-files-empty')).toBeInTheDocument();
  });
  it('offers one download per file, none for an infected one, and passes the record id', () => {
    state.isError = false;
    state.data = { kind: 'company', id: 'c1', items: [file({ source: 'company_document' }), file({ id: 'f2', scan_status: 'infected' })], hidden: 0 };
    render(<RecordFiles kind="company" id="c1" />);
    expect(screen.queryByTestId('record-file-download-f2')).toBeNull();
    fireEvent.click(screen.getByTestId('record-file-download-f1'));
    expect(dl).toHaveBeenCalledWith(expect.objectContaining({ id: 'f1', source: 'company_document' }), 'c1');
  });
});
