import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { RecordColumnLockBadge } from './RecordColumnLocks';

vi.mock('@/api/entityLocks', async (orig) => {
  const actual = await orig() as Record<string, unknown>;
  return {
    ...actual,
    useLockState: () => ({ data: { kind: 'site', id: '11111111-2222-3333-4444-555555555555', locked: false, lock: null, columns: [{ id: 'c1', kind: 'site', field: 'status', reason: 'frozen for audit', locked_at: '2026-12-12', locked_by: 'Admin' }] } }),
  };
});

/** Contract 0.15.10440 (migration 10440, C4-1): a locked column shows its badge with the reason on the record page. */
describe('RecordColumnLockBadge', () => {
  it('shows the locked column and its reason', async () => {
    renderApp(<RecordColumnLockBadge kind="site" id="11111111-2222-3333-4444-555555555555" field="status" testid="badge" />);
    expect(await screen.findByTestId('badge-badge')).toHaveTextContent('frozen for audit');
  });
});
