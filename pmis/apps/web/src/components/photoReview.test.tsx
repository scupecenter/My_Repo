import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { PhotoReview } from './PhotoReview';

const mutate = vi.fn();
vi.mock('@/api/documents', () => ({ useDecidePhotos: () => ({ mutate, isPending: false }) }));
vi.mock('@/api/client', () => ({ fetchBlob: vi.fn(async () => { throw new Error('no thumb'); }) }));
vi.mock('./Toast', () => ({ useToast: () => vi.fn() }));

const files = [
  { id: 'f1', original_name: 'a.jpg', mime_type: 'image/jpeg', qc_status: 'pending' as const },
  { id: 'f2', original_name: 'b.jpg', mime_type: 'image/jpeg', qc_status: 'pending' as const },
  { id: 'f3', original_name: 'c.jpg', mime_type: 'image/jpeg', qc_status: 'rejected' as const, qc_reason: 'blurry' },
];

describe('PhotoReview (Q-02)', () => {
  it('needs a reason for a rejection and sends one batch', async () => {
    const u = userEvent.setup();
    render(<PhotoReview taskId="t1" slotId="s1" files={files} canDecide />);
    expect(screen.getByTestId('photo-reason-f3')).toHaveTextContent('blurry');
    await u.click(screen.getByTestId('photo-accept-f1'));
    await u.click(screen.getByTestId('photo-reject-f2'));
    expect(screen.getByTestId('photo-submit-s1')).toBeDisabled();
    expect(screen.getByTestId('photo-need-reason-s1')).toBeInTheDocument();
    await u.type(screen.getByTestId('photo-why-f2'), 'out of focus');
    expect(screen.getByTestId('photo-submit-s1')).toBeEnabled();
    await u.click(screen.getByTestId('photo-submit-s1'));
    expect(mutate.mock.calls[0]![0]).toEqual({ slotId: 's1', version: undefined, decisions: [{ file_id: 'f1', decision: 'accept' }, { file_id: 'f2', decision: 'reject', reason: 'out of focus' }] });
  });
  it('shows no buttons to someone who cannot decide', () => {
    render(<PhotoReview taskId="t1" slotId="s1" files={files} canDecide={false} />);
    expect(screen.queryByTestId('photo-accept-f1')).toBeNull();
    expect(screen.getByTestId('photo-qc-f3')).toHaveTextContent('Rejected');
  });
});
