import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { Sites } from '@/pages/Sites';
import { renderApp, signIn } from '@/test/utils';

/** N-061: drag an item of the Sites calendar or the My Work calendar to another day; a confirm step saves it through the task entry. */
const T = 20_000;

function dataTransfer() {
  const d: Record<string, string> = {};
  return { setData: (k: string, v: string) => { d[k] = v; }, getData: (k: string) => d[k] ?? '', dropEffect: 'move', effectAllowed: 'all', files: [], items: [], types: [] };
}
function drag(from: HTMLElement, to: HTMLElement) {
  const dt = dataTransfer();
  fireEvent.dragStart(from, { dataTransfer: dt });
  fireEvent.drop(to, { dataTransfer: dt });
}
const cell = (date: string) => within(screen.getByRole('grid')).getAllByRole('gridcell').find((c) => c.getAttribute('data-date') === date)!;

async function toMonth(u: ReturnType<typeof userEvent.setup>, testid: string, title: RegExp) {
  for (let i = 0; i < 36; i++) {
    if (title.test(screen.getByTestId(`${testid}-title`).textContent ?? '')) return;
    await u.click(screen.getByTestId(`${testid}-prev`));
  }
  throw new Error(`month ${title} not reached`);
}

async function sitesCalendar(u: ReturnType<typeof userEvent.setup>) {
  await signIn('pm');
  renderApp(<Sites />, { route: '/sites' });
  await screen.findByTestId('site-row-TR101');
  await u.click(screen.getByTestId('sites-view'));
  await u.click(await screen.findByTestId('sites-layout-calendar'));
  await u.click(screen.getByTestId('sites-view'));
  await u.selectOptions(await screen.findByTestId('sites-calendar-field'), '78');
  await toMonth(u, 'sites-calendar', /March 2026/);
}

describe('N-061 drag to reschedule', () => {
  it('Sites calendar: a drop asks for confirmation and saves the cell date through the task entry', async () => {
    const u = userEvent.setup();
    await sitesCalendar(u);
    const src = cell('2026-03-10');
    const chip = within(src).getAllByTestId('sites-calendar-item')[0]!;
    expect(chip).toHaveTextContent('S360-001');
    drag(chip, cell('2026-03-12'));
    const bar = await screen.findByTestId('sites-calendar-move');
    expect(bar).toHaveTextContent('S360-001');
    expect(bar).toHaveTextContent('2026-03-12');
    await u.click(screen.getByTestId('sites-calendar-move-confirm'));
    await waitFor(() => expect(screen.queryByTestId('sites-calendar-move')).not.toBeInTheDocument());
    // the rows are read again: the chip sits on its new day
    await waitFor(() => expect(within(cell('2026-03-12')).getByText('S360-001')).toBeInTheDocument());
  }, T);

  it('Sites calendar: a locked cell cannot be moved (the confirm step says so and saves nothing)', async () => {
    const u = userEvent.setup();
    await sitesCalendar(u);
    const chip = within(cell('2026-03-10')).getByText('S360-003');
    drag(chip, cell('2026-03-13'));
    await screen.findByTestId('sites-calendar-move-blocked');
    expect(screen.queryByTestId('sites-calendar-move-confirm')).not.toBeInTheDocument();
    await u.click(screen.getByTestId('sites-calendar-move-cancel'));
    expect(screen.queryByTestId('sites-calendar-move')).not.toBeInTheDocument();
    expect(within(cell('2026-03-13')).queryByText('S360-003')).not.toBeInTheDocument();
  }, T);

  it('My Work calendar: a drop asks for confirmation and saves the planned date of a task the caller may edit', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    await screen.findByTestId('my-work-calendar');
    await u.click(screen.getByText(/Calendar \(my tasks/));
    await toMonth(u, 'cal', /October 2026/);
    const chip = within(cell('2026-10-20')).getByText('BG220 Power-on test');
    drag(chip, cell('2026-10-22'));
    const bar = await screen.findByTestId('cal-move');
    expect(bar).toHaveTextContent('BG220 Power-on test');
    expect(bar).toHaveTextContent('2026-10-22');
    await u.click(await screen.findByTestId('cal-move-confirm'));
    await waitFor(() => expect(screen.queryByTestId('cal-move')).not.toBeInTheDocument());
  }, T);

  it('My Work calendar: a task the caller may not edit cannot be moved', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    await screen.findByTestId('my-work-calendar');
    await u.click(screen.getByText(/Calendar \(my tasks/));
    await toMonth(u, 'cal', /October 2026/);
    const chip = within(cell('2026-10-27')).getAllByTestId('cal-item')[0]!;
    drag(chip, cell('2026-10-29'));
    await screen.findByTestId('cal-move-blocked');
    expect(screen.queryByTestId('cal-move-confirm')).not.toBeInTheDocument();
  }, T);
});
