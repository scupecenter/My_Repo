import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { LockWarnDialog, ScheduledLockBadge } from './LockLifecycle';

vi.mock('@/api/lockLifecycle', async (orig) => {
  const actual = await orig() as Record<string, unknown>;
  return {
    ...actual,
    useLockCheck: () => ({ data: { decision: 'warn', mode: 'warn' } }),
    useLockWarnOverride: () => ({ mutate: () => undefined, isPending: false }),
  };
});

/** Contract 0.15.10441 (migration 10441, C4-2): a warn-mode lock shows its warning, and a scheduled lock shows its start. */
describe('LockLifecycle warn dialog and scheduled badge', () => {
  it('shows the warning with explicit confirmation, and the scheduled start', async () => {
    renderApp(<><LockWarnDialog kind="daily_plan" id="11111111-2222-3333-4444-555555555555" testid="warn" onProceed={() => undefined} /><ScheduledLockBadge startsAt="2026-12-20" endsAt={null} testid="sched" /></>);
    expect(await screen.findByTestId('warn-warn')).toHaveTextContent('warning');
    expect(await screen.findByTestId('warn-confirm')).toBeTruthy();
    expect(await screen.findByTestId('sched-scheduled')).toHaveTextContent('2026-12-20');
  });
});
