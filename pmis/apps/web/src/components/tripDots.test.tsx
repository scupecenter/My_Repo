import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { TripDots } from './TripDots';

const mutate = vi.fn();
vi.mock('@/api/fleet', () => ({
  useTripStatus: () => ({
    data: {
      vehicle: { record_id: 'b1', state: 'red', holder: 'Dispatcher One', engineer: 'u1' },
      advance: { record_id: 'a1', state: 'green', holder: 'Finance One', engineer: 'u1' },
      letter: null,
    },
  }),
  useEscalateTrip: () => ({ mutate, isPending: false }),
}));
vi.mock('./Toast', () => ({ useToast: () => vi.fn() }));
vi.mock('./PeoplePicker', () => ({ PeoplePicker: () => null }));

describe('the plan-row request dots (owner voice 2026-11-28)', () => {
  it('renders the standard dot per open kind with the holder in the hint, and only red escalates', async () => {
    const u = userEvent.setup();
    render(<TripDots siteId="site1" />);
    expect(screen.getByTestId('trip-dots-vehicle')).toHaveAttribute('data-state', 'red');
    expect(screen.getByTestId('trip-dots-vehicle')).toHaveAttribute('title', expect.stringContaining('Dispatcher One'));
    expect(screen.getByTestId('trip-dots-advance')).toHaveAttribute('data-state', 'green');
    expect(screen.queryByTestId('trip-dots-letter')).toBeNull();
    expect(screen.queryByTestId('trip-dots-escalate-advance')).toBeNull();
    await u.click(screen.getByTestId('trip-dots-escalate-vehicle'));
    expect(screen.getByTestId('trip-escalate-dialog')).toBeTruthy();
    await u.click(screen.getByText('Escalate', { selector: '[data-testid="trip-escalate-dialog"] button[type="submit"], [data-testid="trip-escalate-dialog"] button' }));
  });
});
