import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CalendarGrid } from './CalendarGrid';

const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });
const items = [{ id: 'a', date: '2026-12-03', label: 'One', tone: 'neutral' }] as never;

describe('CalendarGrid default view', () => {
  const was = window.innerWidth;
  afterEach(() => setWidth(was));
  it('opens as a list on a narrow screen', () => {
    setWidth(390);
    render(<CalendarGrid testid="cal" items={items} onOpen={() => undefined} />);
    expect(screen.getByTestId('cal-view-agenda')).toHaveAttribute('aria-pressed', 'true');
  });
  it('opens as a month on a wide screen', () => {
    setWidth(1280);
    render(<CalendarGrid testid="cal" items={items} onOpen={() => undefined} />);
    expect(screen.getByTestId('cal-view-month')).toHaveAttribute('aria-pressed', 'true');
  });
});
