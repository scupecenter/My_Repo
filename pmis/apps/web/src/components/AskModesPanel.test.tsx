import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { MemoryRouter } from 'react-router-dom';
import { AskModesPanel } from './AskModesPanel';

// PLATREV-20261213-06/07/10/11: the modes surface drives the one guarded
// extension door; every mode renders its own controls and sends its action.
const mutate = vi.fn((_body: Record<string, unknown>, opts?: { onSuccess?: (r: unknown) => void }) => {
  opts?.onSuccess?.({ plan: [{ index: 0, question: 'step one', kind: 'read', requires_confirmation: false }], chats: [] });
});
vi.mock('@/api/ask', () => ({
  useAskExtension: () => ({ mutate, isPending: false }),
}));

describe('AskModesPanel (PLATREV 06/07/10/11)', () => {
  it('06 multi-step: plan request sends multi_step with the question', () => {
    render(<MemoryRouter><AskModesPanel /></MemoryRouter>);
    fireEvent.change(screen.getByTestId('ask-modes-question'), { target: { value: 'sites delayed and why' } });
    fireEvent.click(screen.getByTestId('ask-modes-plan'));
    expect(mutate).toHaveBeenCalledWith(
      { action: 'multi_step', question: 'sites delayed and why' }, expect.anything());
    expect(screen.getByTestId('ask-modes-plan-list')).toBeTruthy();
  });

  it('07 compare and 11 research and 10 saved each expose their panel', () => {
    render(<MemoryRouter><AskModesPanel /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('ask-mode-compare'));
    expect(screen.getByTestId('ask-modes-compare-items')).toBeTruthy();
    fireEvent.change(screen.getByTestId('ask-modes-compare-items'), { target: { value: 'A | sites=10\nB | sites=14' } });
    fireEvent.click(screen.getByTestId('ask-modes-compare-run'));
    expect(mutate).toHaveBeenCalledWith(
      { action: 'compare', items: [{ label: 'A', fields: { sites: 10 } }, { label: 'B', fields: { sites: 14 } }] },
      expect.anything());
    fireEvent.click(screen.getByTestId('ask-mode-research'));
    expect(screen.getByTestId('ask-mode-panel-research')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ask-mode-saved'));
    fireEvent.click(screen.getByTestId('ask-modes-saved-list'));
    expect(mutate).toHaveBeenCalledWith({ action: 'save_share', op: 'list' }, expect.anything());
  });
});
