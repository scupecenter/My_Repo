import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { readSelectOptions, renderApp, signIn } from '@/test/utils';
import { DocumentReview } from './DocumentReview';

const FILE = { id: 'file-1', version: 2, original_name: 'plan-v2.pdf' };
const OTHERS = [{ id: 'file-0', version: 1, original_name: 'plan-v1.pdf' }];

/** GAP2-08: multi-reviewer stamps and the version compare of one document file. */
describe('DocumentReview', () => {
  it('shows the stamp state, saves a stamp and compares two versions', async () => {
    renderApp(<DocumentReview file={FILE} others={OTHERS} />);
    expect(await screen.findByTestId('doc-review-file-1')).toBeInTheDocument();
    expect(await screen.findByTestId('doc-review-state-file-1')).toHaveTextContent('Pending');
    expect(screen.getByTestId('doc-stamps-empty-file-1')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('doc-stamp-type-file-1'), { target: { value: 'approved' } });
    fireEvent.change(screen.getByTestId('doc-stamp-note-file-1'), { target: { value: 'matches the site' } });
    fireEvent.click(screen.getByTestId('doc-stamp-save-file-1'));
    expect(await screen.findByTestId('doc-stamp-stamp-1')).toHaveTextContent('matches the site');
    expect(screen.getByTestId('doc-review-counts-file-1')).toHaveTextContent('1 of 2 approvers');

    fireEvent.change(screen.getByTestId('doc-compare-pick-file-1'), { target: { value: 'file-0' } });
    fireEvent.click(screen.getByTestId('doc-compare-run-file-1'));
    expect(await screen.findByTestId('doc-compare-result-file-1')).toBeInTheDocument();
    expect(screen.getByTestId('doc-compare-meta-file-1')).toHaveTextContent('plan-v2.pdf → plan-v1.pdf');
    expect(screen.getByTestId('doc-redline-file-1-0')).toHaveTextContent('concrete');
    expect(screen.getByTestId('doc-redline-file-1-1')).toHaveTextContent('steel');
  });

  it('does not offer the approve stamp to the uploader of the file', async () => {
    await signIn('pm');
    const own = { id: 'own-file', version: 1, original_name: 'mine.pdf', uploaded_by: { id: '00000000-0000-4000-8000-000000001001', display_name: 'Demo User 01' } };
    renderApp(<DocumentReview file={own} others={OTHERS} />);
    expect(await screen.findByTestId('doc-review-own-file')).toBeInTheDocument();
    expect(await screen.findByTestId('doc-stamp-self-own-file')).toHaveTextContent('You cannot approve your own upload.');
    const stampOptions = await readSelectOptions(userEvent.setup(), screen.getByTestId('doc-stamp-type-own-file'));
    expect(stampOptions.map((o) => o.value)).not.toContain('approved');
    expect(stampOptions.map((o) => o.value)).toContain('reviewed');
  });
});
