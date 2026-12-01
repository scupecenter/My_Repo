import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { DocumentSlot, DocumentVerifyResult } from '@/api/documents';
import { SlotList } from './DocSlots';

const verify = vi.fn(async (_id?: string): Promise<DocumentVerifyResult> => ({ status: 'match', detail: null, recorded_sha256: 'a'.repeat(64) }));
const toast = vi.fn();
vi.mock('@/api/documents', () => ({
  downloadDocument: vi.fn(),
  openDocument: vi.fn(async () => 'x.pdf'),
  suggestSlots: vi.fn(async () => []),
  taskTarget: (t: unknown) => t,
  useAddSlot: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSlotUpload: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useWithdrawFile: () => ({ mutateAsync: vi.fn(), isPending: false }),
  verifyDocument: (id: string) => verify(id),
}));
vi.mock('./Toast', () => ({ useToast: () => toast }));
vi.mock('./LabelPicker', () => ({ LabelPicker: () => null }));
vi.mock('@/api/admin', () => ({ usePicker: () => ({ data: [] }) }));

const slot = {
  id: 's1', doc_code: 'D1', name_en: 'Doc', name_ar: null, kind: 'file', mandatory: true, conditional: false, status: 'uploaded',
  formats: ['pdf'], max_size_mb: 20, max_files: 3, can_upload: true,
  files: [{ id: 'f1', file_group_id: 'g1', version: 1, is_current: true, original_name: 'a.pdf', download_name: 'a.pdf', size_bytes: 2048, mime_type: 'application/pdf' }],
} as unknown as DocumentSlot;

describe('verify the stored bytes of a document (WH-21)', () => {
  it('the verify action calls the endpoint and reports the verdict', async () => {
    render(<SlotList slots={[slot]} target={{ target: 'task', ref: 'T1' } as never} edit />);
    await userEvent.click(screen.getByTestId('file-verify-f1'));
    expect(verify).toHaveBeenCalledWith('f1');
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/matches the SHA-256/), 'ok');
  });
  it('a mismatch is reported as an error', async () => {
    verify.mockResolvedValueOnce({ status: 'mismatch', detail: 'SHA-256 differs from the recorded value', recorded_sha256: 'a'.repeat(64) });
    render(<SlotList slots={[slot]} target={{ target: 'task', ref: 'T1' } as never} edit />);
    await userEvent.click(screen.getByTestId('file-verify-f1'));
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/does NOT match/), 'err');
  });
});
