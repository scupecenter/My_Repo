import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { PresenceBar } from './PresenceBar';
import { SuggestionPanel } from './SuggestionPanel';

vi.mock('@/api/presenceLocks', () => ({
  useLockedRecordPresence: () => ({
    data: {
      editors: [{ id: 'u-1', display_name: 'Sara', employee_id: null, since: '2026-12-12T00:00:00Z', editing_field: 'status' }],
      lock: { locked: true, reason: 'Frozen for audit', locked_by: 'Omar', locked_at: '2026-12-12T00:00:00Z' },
    },
  }),
  hideOwnPresence: async () => undefined,
}));
vi.mock('@/api/recordSuggestions', async (orig) => {
  const actual = await orig() as Record<string, unknown>;
  return {
    ...actual,
    useRecordSuggestions: () => ({ data: [] }),
    useCreateSuggestion: () => ({ mutate: () => undefined, isPending: false }),
    useDecideSuggestion: () => ({ mutate: () => undefined, isPending: false }),
    useWithdrawSuggestion: () => ({ mutate: () => undefined, isPending: false }),
  };
});

/** Contract 0.15.10461 (migration 10461, C4-5): presence shows the editor and the field, plus the early lock warning. */
describe('PresenceBar and SuggestionPanel', () => {
  it('shows who edits which field and warns the editor the record is locked', async () => {
    renderApp(<><PresenceBar kind="site" id="11111111-2222-3333-4444-555555555555" editing testid="presence" /><SuggestionPanel kind="site" id="11111111-2222-3333-4444-555555555555" canDecide testid="sugg" /></>);
    expect(await screen.findByTestId('presence-lock-warning')).toHaveTextContent('Frozen for audit');
    expect(await screen.findByTestId('presence-editor-u-1')).toHaveTextContent('Sara');
    expect(await screen.findByTestId('presence-editor-u-1')).toHaveTextContent('status');
    expect(screen.getByTestId('sugg-propose')).toBeInTheDocument();
  });
});
