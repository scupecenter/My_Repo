import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyDayPinsSection } from '@/components/MyDayPinsSection';
import type { MyDayPins } from '@/api/myDayPins';

/** C5-12 (0.15.10550): the pinned section — pins in order with their source badges, unpin, reorder. */
const fixture = vi.hoisted(() => ({
  day: { enabled: true, late: 0, due_today: 0, awaiting_my_approval: 0, followed_changed: 0, change_days: 3 },
  pins: {
    pins: [
      { kind: 'task', ref_id: '11111111-1111-4111-8111-111111111111', source_box: 'late', position: 0, resolved: true, reason: null, label: 'S-1 T1 · First task', link: '/my-work', state: 'open', level_kind: null },
      { kind: 'approval', ref_id: '22222222-2222-4222-8222-222222222222', source_box: 'awaiting', position: 1, resolved: false, reason: 'gone', label: null, link: null, state: null, level_kind: null },
    ],
    pins_limit: 20, count: 2,
  } as MyDayPins,
  op: { mutate: vi.fn(), isPending: false },
}));
vi.mock('@/api/myDay', () => ({ useMyDay: () => ({ data: fixture.day }) }));
vi.mock('@/api/myDayPins', () => ({
  useMyDayPins: () => ({ data: fixture.pins, isLoading: false, isError: false, refetch: vi.fn() }),
  useMyDayPinOp: () => fixture.op,
}));

const section = () => renderApp(<Routes><Route path="/x" element={<MyDayPinsSection />} /></Routes>, { route: '/x' });

describe('C5-12: the pinned section', () => {
  it('lists the pins in order with their source badges and the count', async () => {
    await signIn('pm');
    section();
    const el = await screen.findByTestId('my-day-pins-section');
    expect(el).toBeInTheDocument();
    expect(screen.getByTestId('my-day-pins-count').textContent).toMatch(/2/);
    expect(screen.getByTestId('my-day-pin-row-task-11111111-1111-4111-8111-111111111111')).toBeInTheDocument();
    expect(screen.getByTestId('my-day-pin-source-task-11111111-1111-4111-8111-111111111111').textContent).toBeTruthy();
    expect(screen.getByTestId('my-day-pin-link-task-11111111-1111-4111-8111-111111111111')).toHaveAttribute('href', '/my-work');
    expect(screen.getByTestId('my-day-pin-unresolved-approval-22222222-2222-4222-8222-222222222222')).toBeInTheDocument();
  });
  it('unpins with one click and moves a pin down with the arrow', async () => {
    await signIn('pm');
    section();
    await screen.findByTestId('my-day-pins-section');
    screen.getByTestId('my-day-pin-unpin-task-11111111-1111-4111-8111-111111111111').click();
    expect(fixture.op.mutate).toHaveBeenCalledWith({ op: 'remove', kind: 'task', ref_id: '11111111-1111-4111-8111-111111111111' });
    screen.getByTestId('my-day-pin-down-task-11111111-1111-4111-8111-111111111111').click();
    expect(fixture.op.mutate).toHaveBeenCalledWith({
      op: 'reorder',
      pins: [
        { kind: 'approval', ref_id: '22222222-2222-4222-8222-222222222222' },
        { kind: 'task', ref_id: '11111111-1111-4111-8111-111111111111' },
      ],
    });
  });
  it('shows the empty state when nothing is pinned', async () => {
    fixture.pins = { pins: [], pins_limit: 20, count: 0 };
    await signIn('pm');
    section();
    await screen.findByTestId('my-day-pins-section');
    expect(screen.getByTestId('my-day-pins-empty')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('my-day-pins-list')).not.toBeInTheDocument());
  });
});
