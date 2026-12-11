import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { CopyLockNote, ExceptionBadge } from './LockExceptions';

vi.mock('@/api/lockExceptions', async (orig) => {
  const actual = await orig() as Record<string, unknown>;
  return {
    ...actual,
    useCopyLockState: () => ({ data: { source_locked: true, copy_locked: false, copied_lock: false } }),
    useLockExceptionFields: () => ({ data: { locked: true, excepted: true, fields: ['status', 'due_date'] } }),
  };
});

/** Contract 0.15.10460 (migration 10460, C4-4): the copy of a locked record is unlocked, and an excepted editor sees their fields. */
describe('LockExceptions copy note and badge', () => {
  it('tells the copier the copy will be unlocked, and shows the excepted editor their fields', async () => {
    renderApp(<><CopyLockNote kind="site" id="11111111-2222-3333-4444-555555555555" testid="copy" /><ExceptionBadge kind="site" id="11111111-2222-3333-4444-555555555555" testid="exc" /></>);
    expect(await screen.findByTestId('copy-copy-note')).toHaveTextContent('The copy will be unlocked');
    expect(await screen.findByTestId('exc-badge')).toHaveTextContent('status, due_date');
  });
});
