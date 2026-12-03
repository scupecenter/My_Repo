import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLocale } from '@/i18n';
import { useConfirm } from './useConfirm';

// DAY1-13: ask() runs the action right away when the organization switched the confirmation off (master switch or this
// area), and otherwise opens the shared dialog: OK runs it, Cancel keeps everything as it was.
const seed = { enabled: true, registers: true, plans: true, personal: true, field: true, lists: true, countdown_seconds: 0 };
const state = vi.hoisted(() => ({ features: { confirm_delete: { enabled: true, registers: true, plans: true, personal: true, field: true, lists: true, countdown_seconds: 0 } } }));
vi.mock('@/api/uiFeatures', () => ({ useUiFeatures: () => state.features }));

function Probe({ scope = 'registers' as const, onAnswer }: { scope?: 'registers' | 'plans'; onAnswer: (ok: boolean) => void }) {
  const { ask, element } = useConfirm();
  return (
    <div>
      <button data-testid="go" onClick={() => void ask({ title: 'Delete the record?', scope, confirmLabel: 'Delete' }).then(onAnswer)}>go</button>
      {element}
    </div>
  );
}

describe('useConfirm', () => {
  beforeEach(() => { applyLocale('en'); state.features = { confirm_delete: { ...seed } }; });

  it('runs right away when the master switch is off', async () => {
    state.features.confirm_delete.enabled = false;
    const onAnswer = vi.fn();
    render(<Probe onAnswer={onAnswer} />);
    fireEvent.click(screen.getByTestId('go'));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true));
    expect(screen.queryByTestId('confirm')).toBeNull();
  });

  it('runs right away when only this area is off', async () => {
    state.features.confirm_delete.registers = false;
    const onAnswer = vi.fn();
    render(<Probe onAnswer={onAnswer} />);
    fireEvent.click(screen.getByTestId('go'));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true));
    expect(screen.queryByTestId('confirm')).toBeNull();
  });

  it('asks with the shared dialog when on: OK runs the action', async () => {
    const onAnswer = vi.fn();
    render(<Probe onAnswer={onAnswer} />);
    fireEvent.click(screen.getByTestId('go'));
    const ok = await screen.findByTestId('confirm-ok');
    expect(screen.getByTestId('confirm').textContent).toContain('Delete the record?');
    fireEvent.click(ok);
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true));
  });

  it('Cancel refuses the action', async () => {
    const onAnswer = vi.fn();
    render(<Probe onAnswer={onAnswer} />);
    fireEvent.click(screen.getByTestId('go'));
    fireEvent.click(await screen.findByTestId('confirm-cancel'));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));
  });
});
