import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { DocumentLibrary } from './DocumentLibrary';

// N-100 (contract 0.15.875): a photo document type can block the send of a task below its photo minimum. Off by default; the checkbox is in the photo rules of the type.
describe('document type photo rule: blocks send', () => {
  it('shows the off-by-default checkbox with its note for a photo type only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<DocumentLibrary />);
    await u.click(await screen.findByTestId('lib-new'));
    expect(screen.queryByTestId('doc-blocks-send')).toBeNull();
    await u.selectOptions(await screen.findByTestId('doc-kind'), 'photo');
    const box = await screen.findByTestId('doc-blocks-send');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('doc-photo-rules')).toHaveTextContent('Block sending until the photos are complete');
    await u.click(box);
    expect(box).toBeChecked();
  }, 30_000);
});
