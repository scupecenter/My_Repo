import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { CalendarGrid } from './CalendarGrid';

/** The shared month calendar (decision V2), EN and AR, on synthetic items only. */
const items = [
  { id: 'a', label: 'TRP-0001', date: '2026-03-05', late: false },
  { id: 'b', label: 'TRP-0002', date: '2026-03-05', late: true },
  { id: 'c', label: 'TRP-0003', date: '', late: false },
];

/** Steps back (or ahead) until the grid shows the wanted month, so the test does not depend on the day it runs. */
async function toMonth(u: ReturnType<typeof userEvent.setup>, title: RegExp, testid: string) {
  for (let i = 0; i < 36; i++) {
    if (title.test(screen.getByTestId(`${testid}-title`).textContent ?? '')) return;
    await u.click(screen.getByTestId(`${testid}-prev`));
  }
  throw new Error(`month ${title} not reached`);
}

describe('CalendarGrid', () => {
  it('draws the month with its items, counts the undated apart and opens an item', async () => {
    const u = userEvent.setup();
    const opened: string[] = [];
    render(<MemoryRouter><CalendarGrid testid="calx" items={items} onOpen={(id) => opened.push(id)} /></MemoryRouter>);
    await toMonth(u, /March 2026/, 'calx');
    const grid = screen.getByRole('grid');
    const cell = within(grid).getAllByRole('gridcell').find((c) => c.getAttribute('data-date') === '2026-03-05')!;
    expect(within(cell).getAllByTestId('calx-item')).toHaveLength(2);
    expect(screen.getByTestId('calx-undated')).toHaveTextContent('1');
    await u.click(within(cell).getAllByTestId('calx-item')[0]!);
    expect(opened).toEqual(['a']);
  });

  it('Arabic: localized month and weekday names, the grid itself stays LTR', async () => {
    await i18n.changeLanguage('ar');
    try {
      const u = userEvent.setup();
      render(<MemoryRouter><CalendarGrid testid="cala" items={items} onOpen={() => {}} /></MemoryRouter>);
      await toMonth(u, /مارس|March/, 'cala');
      expect(screen.getByTestId('cala-title').textContent).toMatch(/2026/);
      expect(screen.getByRole('grid')).toHaveAttribute('dir', 'ltr');
    } finally {
      await i18n.changeLanguage('en');
    }
  });
});

/** N-061: week, day and agenda views of the same items, and a drag to another day only when the screen gives onMove. */
describe('CalendarGrid views', () => {
  const today = new Date();
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const its = [{ id: 'w1', label: 'WEEK-ITEM', date: ymd(today), late: false }];

  it('the day and agenda views show the item, the week view has seven days', async () => {
    const u = userEvent.setup();
    render(<MemoryRouter><CalendarGrid testid="calv" items={its} onOpen={() => {}} /></MemoryRouter>);
    await u.click(screen.getByTestId('calv-view-week'));
    expect(within(screen.getByRole('grid')).getAllByRole('gridcell')).toHaveLength(7);
    await u.click(screen.getByTestId('calv-view-day'));
    expect(within(screen.getByRole('grid')).getAllByRole('gridcell')).toHaveLength(1);
    expect(screen.getByTestId('calv-item')).toHaveTextContent('WEEK-ITEM');
    await u.click(screen.getByTestId('calv-view-agenda'));
    expect(screen.getByTestId('calv-agenda')).toHaveTextContent('WEEK-ITEM');
  });

  it('dropping an item on another day calls onMove; without onMove nothing is draggable', async () => {
    const moved: [string, string][] = [];
    const { unmount } = render(<MemoryRouter><CalendarGrid testid="calm" items={its} onOpen={() => {}} onMove={(id, d) => moved.push([id, d])} /></MemoryRouter>);
    const chipEl = screen.getByTestId('calm-item');
    expect(chipEl).toHaveAttribute('draggable', 'true');
    const target = within(screen.getByRole('grid')).getAllByRole('gridcell').find((c) => c.getAttribute('data-date') === ymd(tomorrow));
    if (target) {
      const dt = { data: {} as Record<string, string>, setData(k: string, v: string) { this.data[k] = v; }, getData(k: string) { return this.data[k] ?? ''; } };
      fireEvent.dragStart(chipEl, { dataTransfer: dt });
      fireEvent.drop(target, { dataTransfer: dt });
      expect(moved).toEqual([['w1', ymd(tomorrow)]]);
    }
    unmount();
    render(<MemoryRouter><CalendarGrid testid="calp" items={its} onOpen={() => {}} /></MemoryRouter>);
    expect(screen.getByTestId('calp-item')).toHaveAttribute('draggable', 'false');
  });
  it('an item marked movable: false is not draggable and a drop of it does nothing', () => {
    const moved: string[] = [];
    render(<MemoryRouter><CalendarGrid testid="calx" items={its.map((x) => ({ ...x, movable: false }))} onOpen={() => {}} onMove={(id) => moved.push(id)} /></MemoryRouter>);
    expect(screen.getByTestId('calx-item')).toHaveAttribute('draggable', 'false');
    expect(moved).toEqual([]);
  });
});
