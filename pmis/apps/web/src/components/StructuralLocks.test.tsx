import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { ProgramLockButton, ViewLockBadge } from './StructuralLocks';

vi.mock('@/api/structuralLocks', () => ({
  useViewLocks: () => ({ data: [{ id: 'v-1', kind: 'saved_view', key: 'my-view', scope: { columns: true, order: true, filters: false }, reason: 'Quarter close', locked_at: '2026-12-12T00:00:00Z', locked_by: 'Omar' }] }),
  useSetViewLock: () => ({ mutate: () => undefined, isPending: false }),
  useProgramLockState: () => ({ data: { locked: true, reason: 'Board decision', cascade: true } }),
  useSetProgramLock: () => ({ mutate: () => undefined, isPending: false }),
}));

/** Contract 0.15.10462 (migration 10462, C4-6): a frozen structure shows its badge; a frozen program shows its badge. */
describe('StructuralLocks badges', () => {
  it('shows the frozen structure badge with its scope, and the frozen program badge', async () => {
    renderApp(<><ViewLockBadge kind="saved_view" viewKey="my-view" testid="view" /><ProgramLockButton kind="program" id="11111111-2222-3333-4444-555555555555" testid="prog" /></>);
    expect(await screen.findByTestId('view-badge')).toHaveTextContent('columns, order');
    expect(await screen.findByTestId('prog-badge')).toBeInTheDocument();
  });
});
