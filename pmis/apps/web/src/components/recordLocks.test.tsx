import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { RecordLockButton } from './EntityLocks';
import { RecordLocks } from '../pages/settings/RecordLocks';
import { renderApp, signIn } from '@/test/utils';

const SITE1 = '11111111-1111-4111-8111-111111111111';
const SITE2 = '22222222-2222-4222-8222-222222222222';
const SITE3 = '33333333-3333-4333-8333-333333333333';

describe('Record locks (10200)', () => {
  it('locks a site with a reason, shows the badge, and unlocks it again', async () => {
    await signIn('pm');
    renderApp(<RecordLockButton kind="site" id={SITE1} testid="rl" />);
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('rl'));
    await u.type(screen.getByTestId('rl-dialog-reason'), 'Frozen for audit');
    await u.click(screen.getByTestId('rl-dialog-submit'));
    expect(await screen.findByTestId('rl-badge')).toBeInTheDocument();
    await u.click(screen.getByTestId('rl'));
    await u.type(screen.getByTestId('rl-dialog-reason'), 'Audit finished');
    await u.click(screen.getByTestId('rl-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('rl-badge')).not.toBeInTheDocument());
  }, 15_000);

  it('gives a non-admin the badge but no lock controls', async () => {
    await signIn('pm');
    await api.post(`/entity-locks/site/${SITE2}`, { body: { reason: 'Frozen for audit' } });
    await signIn('reviewer');
    renderApp(<RecordLockButton kind="site" id={SITE2} testid="rl" />);
    expect(await screen.findByTestId('rl-badge')).toBeInTheDocument();
    expect(screen.queryByTestId('rl')).not.toBeInTheDocument();
    await signIn('pm');
    await api.del(`/entity-locks/site/${SITE2}`, { body: { reason: 'Cleanup after the reviewer check' } });
  }, 15_000);

  it('lists the open lock in the central list and unlocks it from there', async () => {
    await signIn('pm');
    await api.post(`/entity-locks/site/${SITE3}`, { body: { reason: 'List probe lock' } });
    renderApp(<RecordLocks />);
    const u = userEvent.setup();
    expect(await screen.findByText('List probe lock')).toBeInTheDocument();
    await u.click(await screen.findByRole('button', { name: 'Unlock' }));
    await u.type(screen.getByTestId('record-lock-unlock-dialog-reason'), 'List probe done');
    await u.click(screen.getByTestId('record-lock-unlock-dialog-submit'));
    await waitFor(() => expect(screen.queryByText('List probe lock')).not.toBeInTheDocument());
  }, 15_000);
});
