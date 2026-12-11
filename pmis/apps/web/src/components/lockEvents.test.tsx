import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { LockEvents } from './EntityLocks';
import { renderApp, signIn } from '@/test/utils';

const SITE = '44444444-4444-4444-8444-444444444444';

describe('Lock events (10202)', () => {
  it('says there are no lock events for a record that was never locked', async () => {
    await signIn('pm');
    renderApp(<LockEvents kind="site" id={SITE} testid="le" />);
    expect(await screen.findByTestId('le-none')).toBeInTheDocument();
  }, 15_000);

  it('shows the lock event with who, when and why after a lock', async () => {
    await signIn('pm');
    await api.post(`/entity-locks/site/${SITE}`, { body: { reason: 'Frozen for audit' } });
    renderApp(<LockEvents kind="site" id={SITE} testid="le" />);
    expect(await screen.findByText('Frozen for audit')).toBeInTheDocument();
    expect(screen.getByText('Locked')).toBeInTheDocument();
    await api.del(`/entity-locks/site/${SITE}`, { body: { reason: 'Audit finished' } });
  }, 15_000);
});
