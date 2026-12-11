import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { LockCountWidget } from './LockManagement';

vi.mock('@/api/lockManagement', async (orig) => {
  const actual = await orig() as Record<string, unknown>;
  return {
    ...actual,
    useLockStats: () => ({ data: { total_open: 3, column_locks_open: 1, by_kind: [{ kind: 'daily_plan', count: 2 }, { kind: 'site', count: 1 }], oldest: null, top_lockers: [] } }),
  };
});

/** Contract 0.15.10442 (migration 10442, C4-3): the count widget shows the locked total by kind. */
describe('LockCountWidget', () => {
  it('shows the total and the per-kind counts', async () => {
    renderApp(<LockCountWidget testid="count" />);
    expect(await screen.findByTestId('count-total')).toHaveTextContent('3');
    expect(await screen.findByTestId('count-kind-daily_plan')).toHaveTextContent('2');
  });
});
