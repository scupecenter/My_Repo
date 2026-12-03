import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { FormDialog } from './FormDialog';

// Unification decision 4, batch 1: the moved dialogs keep their older testids through the ids map, and a page can name its reason field and minimum.
describe('FormDialog', () => {
  it("keeps a moved dialog's older testids through the ids map", async () => {
    renderApp(<FormDialog open onClose={() => {}} title="Reject" testid="reject" ids={{ dialog: 'old-dialog', submit: 'old-save', reason: 'old-reason', reasonError: 'old-err', error: 'old-error' }} onSubmit={() => {}} />);
    expect(await screen.findByTestId('old-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('old-reason')).toBeInTheDocument();
    expect(screen.getByTestId('old-save')).toBeInTheDocument();
  });

  it('honours a custom reason label and a longer minimum', async () => {
    const u = userEvent.setup();
    const onSubmit = vi.fn();
    renderApp(<FormDialog open onClose={() => {}} title="Approve" testid="appr" reasonLabel="Note" minReason={5} onSubmit={onSubmit} />);
    expect(await screen.findByText('Note')).toBeInTheDocument();
    await u.type(screen.getByTestId('appr-reason'), 'four');
    await u.click(screen.getByTestId('appr-submit'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByTestId('appr-reason-error')).toBeInTheDocument();
    await u.type(screen.getByTestId('appr-reason'), ' chars');
    await u.click(screen.getByTestId('appr-submit'));
    expect(onSubmit).toHaveBeenCalledWith('four chars');
  });
});
