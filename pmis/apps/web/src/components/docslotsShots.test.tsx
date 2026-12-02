import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { DocumentSlot } from '@/api/documents';
import { SlotList } from './DocSlots';

/** N-100 part 2: named shots on a photo slot. */
const upload = vi.fn(async (_a?: { shot?: string }) => ({}));
vi.mock('@/api/documents', () => ({
  downloadDocument: vi.fn(),
  suggestSlots: vi.fn(async () => []),
  taskTarget: (t: unknown) => t,
  useAddSlot: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSlotUpload: () => ({ mutateAsync: upload, isPending: false }),
  useWithdrawFile: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('./LabelPicker', () => ({ LabelPicker: () => null }));
vi.mock('./Toast', () => ({ useToast: () => vi.fn() }));
vi.mock('@/api/admin', () => ({ usePicker: () => ({ data: [] }) }));
afterEach(() => upload.mockClear());

const slot = (extra: Record<string, unknown>): DocumentSlot => ({
  id: 's1', doc_code: 'P1', name_en: 'Site photos', name_ar: null, kind: 'photo', mandatory: false, conditional: false,
  status: 'missing', formats: ['jpg'], max_size_mb: 20, max_files: null, files: [], can_upload: true, ...extra,
} as unknown as DocumentSlot);
const list = (s: DocumentSlot) => render(<SlotList slots={[s]} target={{ target: 'task', ref: 'T1' } as never} edit />);

describe('named shots on a photo slot', () => {
  it('offers no shot pick when the type names none', () => {
    list(slot({}));
    expect(screen.queryByTestId('slot-shot-s1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('slot-shots-missing-s1')).not.toBeInTheDocument();
  });
  it('lists the missing shots and uploads with the picked one', async () => {
    list(slot({ photo_shots: ['Front', 'Cable'], shots_missing: ['Cable'] }));
    expect(screen.getByTestId('slot-shots-missing-s1')).toHaveTextContent('Cable');
    const u = userEvent.setup();
    await u.selectOptions(screen.getByTestId('slot-shot-s1'), 'Cable');
    await u.upload(screen.getByTestId('slot-input-s1'), new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' }));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[0]).toMatchObject({ shot: 'Cable' });
  });
  it('an untagged upload still works', async () => {
    list(slot({ photo_shots: ['Front'] }));
    const u = userEvent.setup();
    await u.upload(screen.getByTestId('slot-input-s1'), new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' }));
    expect(upload).toHaveBeenCalledTimes(1);
    expect((upload.mock.calls[0]?.[0] as { shot?: string }).shot).toBeUndefined();
  });
});
