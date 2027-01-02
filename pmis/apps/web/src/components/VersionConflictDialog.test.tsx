import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { VersionConflictDialog } from './VersionConflictDialog';

/** Contract 0.15.10463 (migration 10463, C4-7): the conflict dialog shows both copies and keeps the draft. */
describe('VersionConflictDialog', () => {
  it('shows the current copy and the draft, and offers reload or keep-draft', async () => {
    renderApp(<VersionConflictDialog current={'{"status": "done"}'} draft={'{"status": "open"}'} testid="conflict" onReload={() => undefined} onKeepDraft={() => undefined} />);
    expect(await screen.findByTestId('conflict')).toBeInTheDocument();
    expect(screen.getByTestId('conflict-view')).toHaveTextContent('"status": "done"');
    const user = userEvent.setup();
    await user.click(screen.getByTestId('conflict-show-draft'));
    expect(screen.getByTestId('conflict-view')).toHaveTextContent('"status": "open"');
    expect(screen.getByTestId('conflict-reload')).toBeInTheDocument();
    expect(screen.getByTestId('conflict-keep-draft')).toBeInTheDocument();
  });
});
