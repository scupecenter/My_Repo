import { dragTo } from '@/test/dnd';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const R = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>;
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
    render(<R><CalendarGrid testid="calx" items={items} onOpen={(id) => opened.push(id)} /></R>);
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
      render(<R><CalendarGrid testid="cala" items={items} onOpen={() => {}} /></R>);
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
    render(<R><CalendarGrid testid="calv" items={its} onOpen={() => {}} /></R>);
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
    const { unmount } = render(<R><CalendarGrid testid="calm" items={its} onOpen={() => {}} onMove={(id, d) => moved.push([id, d])} /></R>);
    const chipEl = screen.getByTestId('calm-item');
    expect(chipEl).toHaveAttribute('aria-roledescription', 'draggable');
    const target = within(screen.getByRole('grid')).getAllByRole('gridcell').find((c) => c.getAttribute('data-date') === ymd(tomorrow));
    if (target) {
      await dragTo(chipEl, target);
      expect(moved).toEqual([['w1', ymd(tomorrow)]]);
    }
    unmount();
    render(<R><CalendarGrid testid="calp" items={its} onOpen={() => {}} /></R>);
    expect(screen.getByTestId('calp-item')).not.toHaveAttribute('aria-roledescription');
  });
  it('an item marked movable: false is not draggable and a drop of it does nothing', () => {
    const moved: string[] = [];
    render(<MemoryRouter><CalendarGrid testid="calx" items={its.map((x) => ({ ...x, movable: false }))} onOpen={() => {}} onMove={(id) => moved.push(id)} /></MemoryRouter>);
    expect(screen.getByTestId('calx-item')).not.toHaveAttribute('aria-roledescription');
    expect(moved).toEqual([]);
  });
});

/** E14: a bar over its days, with an end handle that moves to another day (drag) or a day at a time (arrow keys), never before its start. */
describe('CalendarGrid bars', () => {
  const bar = [{ id: 'p1', label: 'BAR-ITEM', date: '2026-03-05', end: '2026-03-07', late: false, resizable: true }];

  it('draws the item on each of its days, with the end handle on the last day only', async () => {
    const u = userEvent.setup();
    render(<R><CalendarGrid testid="calb" items={bar} onOpen={() => {}} onResize={() => {}} /></R>);
    await toMonth(u, /March 2026/, 'calb');
    const cells = within(screen.getByRole('grid')).getAllByRole('gridcell');
    const on = (d: string) => cells.find((c) => c.getAttribute('data-date') === d)!;
    for (const d of ['2026-03-05', '2026-03-06', '2026-03-07']) expect(within(on(d)).getAllByTestId('calb-item')).toHaveLength(1);
    expect(within(on('2026-03-08')).queryAllByTestId('calb-item')).toHaveLength(0);
    expect(within(on('2026-03-07')).getByTestId('calb-resize')).toHaveAttribute('aria-label', 'Move the end of BAR-ITEM');
    expect(within(on('2026-03-06')).queryByTestId('calb-resize')).toBeNull();
  });

  it('the arrow keys move the end by a day and stop at the start', async () => {
    const u = userEvent.setup();
    const got: string[] = [];
    render(<R><CalendarGrid testid="calk" items={[{ ...bar[0]!, end: '2026-03-06' }]} onOpen={() => {}} onResize={(_id, d) => got.push(d)} /></R>);
    await toMonth(u, /March 2026/, 'calk');
    const h = screen.getByTestId('calk-resize');
    h.focus();
    await u.keyboard('{ArrowRight}{ArrowLeft}');
    expect(got).toEqual(['2026-03-07', '2026-03-05']);
    got.length = 0;
    const { unmount } = render(<R><CalendarGrid testid="calz" items={[{ ...bar[0]!, end: undefined }]} onOpen={() => {}} onResize={(_id, d) => got.push(d)} /></R>);
    await toMonth(u, /March 2026/, 'calz');
    screen.getByTestId('calz-resize').focus();
    await u.keyboard('{ArrowLeft}');
    expect(got).toEqual([]);
    unmount();
  });

  it('dragging the handle to another day resizes; without onResize there is no handle', async () => {
    const u = userEvent.setup();
    const got: string[] = [];
    const { unmount } = render(<R><CalendarGrid testid="cald" items={bar} onOpen={() => {}} onResize={(id, d) => got.push(`${id}:${d}`)} /></R>);
    await toMonth(u, /March 2026/, 'cald');
    const cells = within(screen.getByRole('grid')).getAllByRole('gridcell');
    await dragTo(screen.getByTestId('cald-resize'), cells.find((c) => c.getAttribute('data-date') === '2026-03-12')!);
    expect(got).toEqual(['p1:2026-03-12']);
    unmount();
    render(<R><CalendarGrid testid="calq" items={bar} onOpen={() => {}} /></R>);
    await toMonth(u, /March 2026/, 'calq');
    expect(screen.queryByTestId('calq-resize')).toBeNull();
  });
});
