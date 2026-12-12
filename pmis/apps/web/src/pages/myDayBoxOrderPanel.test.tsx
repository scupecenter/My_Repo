import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyDayBoxOrderPanel } from '@/components/MyDayBoxOrderPanel';
import type { MyDayBoxKey } from '@/api/myDayPins';

/** C5-12 (0.15.10551): the box-order panel — saved order applied, arrows reorder, reset restores the default. */
const fixture = vi.hoisted(() => ({
  prefs: { box_order: ['inbox', 'late'] },
  save: { mutate: vi.fn(), isPending: false },
}));
vi.mock('@/api/myDayPins', () => ({
  useMyDayPrefs: () => ({ data: fixture.prefs, isLoading: false }),
  useSaveMyDayPrefs: () => fixture.save,
}));

const boxes: MyDayBoxKey[] = ['late', 'due_today', 'inbox'];
const panel = () => renderApp(<Routes><Route path="/x" element={<MyDayBoxOrderPanel boxes={boxes} />} /></Routes>, { route: '/x' });

describe('C5-12: the box-order panel', () => {
  it('lists the visible boxes in the saved order', async () => {
    await signIn('pm');
    panel();
    const list = await screen.findByTestId('my-day-order-list');
    expect(list).toBeInTheDocument();
    const rows = screen.getAllByTestId(/^my-day-order-row-/).map((el) => el.getAttribute('data-testid'));
    expect(rows).toEqual(['my-day-order-row-inbox', 'my-day-order-row-late', 'my-day-order-row-due_today']);
  });
  it('moves a box down with the arrow, keeping the hidden boxes in their saved places', async () => {
    await signIn('pm');
    panel();
    await screen.findByTestId('my-day-order-list');
    screen.getByTestId('my-day-order-down-inbox').click();
    expect(fixture.save.mutate).toHaveBeenCalledWith({
      box_order: ['late', 'inbox', 'due_today', 'awaiting', 'followed', 'daily_plan', 'meetings', 'gate_decisions', 'pmo_approvals', 'benefit_reviews', 'risk_escalations'],
    });
  });
  it('restores the default order with one click', async () => {
    await signIn('pm');
    panel();
    await screen.findByTestId('my-day-order-list');
    screen.getByTestId('my-day-order-reset').click();
    expect(fixture.save.mutate).toHaveBeenCalledWith({ box_order: [] });
  });
});
