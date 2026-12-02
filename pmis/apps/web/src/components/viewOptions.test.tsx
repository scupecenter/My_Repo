import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { CalendarGrid } from './CalendarGrid';

/** Unification 2 (calendars/timelines and maps batch): the shared view keeps its layout choice per screen on this device. */
const items = [{ id: 'a', label: 'TRP-0001', date: '2026-03-05', late: false }];

describe('ViewOptions: the calendar layout is kept per screen', () => {
  it('no screen key: the choice resets to month on the next visit, as before', async () => {
    const u = userEvent.setup();
    const one = render(<MemoryRouter><CalendarGrid testid="cal-a" items={items} onOpen={() => {}} /></MemoryRouter>);
    await u.click(screen.getByTestId('cal-a-view-week'));
    expect(screen.getByTestId('cal-a-view-week')).toHaveAttribute('aria-pressed', 'true');
    one.unmount();
    render(<MemoryRouter><CalendarGrid testid="cal-a" items={items} onOpen={() => {}} /></MemoryRouter>);
    expect(screen.getByTestId('cal-a-view-month')).toHaveAttribute('aria-pressed', 'true');
  });

  it('a screen key keeps the choice for that screen only', async () => {
    const u = userEvent.setup();
    const one = render(<MemoryRouter><CalendarGrid testid="cal-b" items={items} onOpen={() => {}} screen="sites" /></MemoryRouter>);
    await u.click(screen.getByTestId('cal-b-view-agenda'));
    expect(screen.getByTestId('cal-b-view-agenda')).toHaveAttribute('aria-pressed', 'true');
    one.unmount();
    // another screen still opens on its own choice (the month default)
    const two = render(<MemoryRouter><CalendarGrid testid="cal-c" items={items} onOpen={() => {}} screen="my-work" /></MemoryRouter>);
    expect(screen.getByTestId('cal-c-view-month')).toHaveAttribute('aria-pressed', 'true');
    two.unmount();
    // and the first screen remembers
    render(<MemoryRouter><CalendarGrid testid="cal-b" items={items} onOpen={() => {}} screen="sites" /></MemoryRouter>);
    expect(screen.getByTestId('cal-b-view-agenda')).toHaveAttribute('aria-pressed', 'true');
  });
});
