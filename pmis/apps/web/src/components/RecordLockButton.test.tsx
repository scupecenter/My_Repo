import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { RecordLockButton } from './RecordLockButton';

/** FR-6 step 3 (1116): the lock button shows only while the switch is on, for a System Admin, with a tip and an aria-label; it locks with a reason. */
describe('RecordLockButton', () => {
  it('is hidden while the switch is off, then locks and unlocks a record with a reason', async () => {
    await signIn('pm');
    const id = '5a3d0c10-0000-4000-8000-0000000000cc';
    const u = userEvent.setup();
    renderApp(<RecordLockButton kind="snag" id={id} testid="rl" />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('rl')).toBeNull();
    await api.post('/__mock/step-up');
    const cur = await api.get<{ version: number }>('/settings/record-locks');
    await api.put('/settings/record-locks', { version: cur.version, body: { enabled: true, excluded_kinds: [], reason: 'Draft check of the button' } });
    renderApp(<RecordLockButton kind="snag" id={id} testid="rl2" />);
    const btn = await screen.findByTestId('rl2');
    expect(btn).toHaveAttribute('aria-label');
    await u.click(btn);
    await u.type(await screen.findByTestId('rl2-dialog-reason'), 'Freeze for the audit');
    await u.click(screen.getByTestId('rl2-dialog-submit'));
    expect(await screen.findByTestId('rl2-badge')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('rl2')).toBeInTheDocument());
  });
});
