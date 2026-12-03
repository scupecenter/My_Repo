import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { RegisterDefinition, RegisterField, RegisterRecord } from '@/api/types';
import { api } from '@/api/client';
import { siteIdOf } from '@/mocks/sites';
import { RegisterCalendar, layoutsOf } from '@/components/RegisterViews';
import { renderApp, signIn } from '@/test/utils';
import { dragTo } from '@/test/dnd';
import { RegisterPage } from './Register';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

/**
 * Decision V2: the register calendar. The Procurement register has date fields (PR Date first); Meetings has none and offers no Calendar. Synthetic mock
 * data only: the PRs of September 2026.
 */
const Where = () => { const l = useLocation(); return <output data-testid="where">{l.search}</output>; };
const App = () => <><Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes><Where /></>;
const where = () => screen.getByTestId('where').textContent ?? '';
const T = 20_000;

async function toMonth(u: ReturnType<typeof userEvent.setup>, title: RegExp) {
  for (let i = 0; i < 36; i++) {
    if (title.test(screen.getByTestId('register-calendar-title').textContent ?? '')) return;
    await u.click(screen.getByTestId('register-calendar-prev'));
  }
  throw new Error(`month ${title} not reached`);
}

describe('V2 register calendar', () => {
  it('E14: the Layout panel offers an End date field, kept in the URL as cale, that is never the start field', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<App />, { route: '/registers/procurement?layout=calendar' });
    await screen.findByTestId('register-calendar');
    await u.click(screen.getByTestId('register-view'));
    const end = await screen.findByTestId('register-calendar-end');
    expect(end).toHaveValue('');
    const start = (screen.getByTestId('register-calendar-field') as HTMLSelectElement).value;
    expect(within(end).queryByRole('option', { name: new RegExp(`^${start}$`) })).toBeNull();
    const pick = Array.from((end as HTMLSelectElement).options).find((o) => o.value && o.value !== start)!;
    await u.selectOptions(end, pick.value);
    expect(where()).toContain(`cale=${pick.value}`);
  }, T);

  it('Procurement: Calendar in the Layout panel, items on the PR Date, the field is chosen in the panel and kept in the URL', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<App />, { route: '/registers/procurement' });
    await screen.findByTestId('register-list-card');
    await u.click(screen.getByTestId('register-view'));
    await u.click(await screen.findByTestId('register-layout-calendar'));
    expect(where()).toContain('layout=calendar');
    await screen.findByTestId('register-calendar');
    // the field select lives in the Layout panel options and defaults to the first date field (PR Date)
    await u.click(screen.getByTestId('register-view'));
    const sel = await screen.findByTestId('register-calendar-field');
    expect(sel).toHaveValue('pr_date');
    await toMonth(u, /September 2026/);
    const grid = screen.getByRole('grid');
    const cell = within(grid).getAllByRole('gridcell').find((c) => c.getAttribute('data-date') === '2026-09-02')!;
    expect(within(cell).getByTestId('register-calendar-item')).toHaveTextContent('TR101');
    // another date field through the panel, kept in the URL (the panel closed while the months were stepped: open it again)
    await u.click(screen.getByTestId('register-view'));
    await u.selectOptions(await screen.findByTestId('register-calendar-field'), 'po_wo_date');
    expect(where()).toContain('calf=po_wo_date');
    expect(where()).toContain('layout=calendar');
  }, T);

  it('E13: a drag to another day goes to the page save with the date field; a record the user may not edit is refused and nothing is saved', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<App />, { route: '/registers/procurement?layout=calendar' });
    await screen.findByTestId('register-calendar');
    await toMonth(u, /September 2026/);
    const cells = within(screen.getByRole('grid')).getAllByRole('gridcell');
    const from = cells.find((c) => c.getAttribute('data-date') === '2026-09-02')!;
    const to = cells.find((c) => c.getAttribute('data-date') === '2026-09-03')!;
    await dragTo(within(from).getByTestId('register-calendar-item'), to);
    // this record has no edit action for this user: the refusal shows and the item stays on its day
    expect(await screen.findByText(/cannot edit this record/i)).toBeInTheDocument();
    expect(within(from).getAllByTestId('register-calendar-item')).toHaveLength(1);
  }, T);

  it('E13: an editable record moved to another day calls onMove with the date field and the day', async () => {
    const def = { register_key: 'x', name_en: 'X', name_ar: 'X', module_key: 'x', site_scoped: false, fields: [{ code: 'd1', name_en: 'D', name_ar: 'D', type: 'date' }, { code: 'n', name_en: 'N', name_ar: 'N', type: 'text', in_list: true }] } as unknown as RegisterDefinition;
    const rec = { id: 'r1', state: 'draft', data: { d1: '2026-09-02', n: 'AA1' }, allowed_actions: ['edit'], locked: false } as unknown as RegisterRecord;
    const onMove = vi.fn();
    renderApp(<RegisterCalendar def={def} records={[rec]} field={def.fields[0]} onOpen={() => {}} onMove={onMove} />);
    const u = userEvent.setup();
    await toMonth(u, /September 2026/);
    const cells = within(screen.getByRole('grid')).getAllByRole('gridcell');
    const from = cells.find((c) => c.getAttribute('data-date') === '2026-09-02')!;
    const to = cells.find((c) => c.getAttribute('data-date') === '2026-09-05')!;
    await dragTo(within(from).getByTestId('register-calendar-item'), to);
    expect(onMove).toHaveBeenCalledWith(rec, 'd1', '2026-09-05');
  }, T);

  it('dragging a draft record to another day saves the date field through the normal edit path', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    // a fresh draft is editable by its L1, so its chip can be dragged
    const made = await api.post<RegisterRecord>('/registers/procurement/records', { body: { site_id: siteIdOf(6), data: { scope: 'HLC', delivery: 'Outsourced', pr_no: 'PR-DRAG', pr_date: '2026-09-20', order_status: 'Open' } } });
    renderApp(<App />, { route: '/registers/procurement?layout=calendar' });
    await screen.findByTestId('register-calendar');
    await toMonth(u, /September 2026/);
    const cellOf = (d: string) => within(screen.getByRole('grid')).getAllByRole('gridcell').find((c) => c.getAttribute('data-date') === d)!;
    const chipEl = await waitFor(() => {
      const c = within(cellOf('2026-09-20')).getAllByTestId('register-calendar-item').find((x) => x.getAttribute('draggable') === 'true');
      expect(c).toBeTruthy();
      return c!;
    }, { timeout: 10_000 });
    const dt = { data: {} as Record<string, string>, setData(k: string, v: string) { this.data[k] = v; }, getData(k: string) { return this.data[k] ?? ''; } };
    fireEvent.dragStart(chipEl, { dataTransfer: dt });
    fireEvent.drop(cellOf('2026-09-25'), { dataTransfer: dt });
    await waitFor(async () => {
      const saved = await api.get<RegisterRecord>(`/registers/procurement/records/${made.id}`);
      expect(saved.data.pr_date).toBe('2026-09-25');
    }, { timeout: 10_000 });
  }, T);

  it('layoutsOf: the calendar only where the definition has a date field', () => {
    const base = { register_key: 'x', name_en: 'X', name_ar: 'X', module_key: 'x', site_scoped: false, fields: [] } as unknown as RegisterDefinition;
    const dateF = { code: 'd1', name_en: 'D', name_ar: 'D', type: 'date' } as unknown as RegisterField;
    expect(layoutsOf({ ...base, fields: [{ code: 't', name_en: 'T', name_ar: 'T', type: 'text' } as unknown as RegisterField] })).toEqual(['list', 'wide', 'board', 'gallery', 'feed', 'chart', 'pivot']);
    expect(layoutsOf({ ...base, fields: [dateF] })).toEqual(['list', 'wide', 'board', 'gallery', 'feed', 'calendar', 'timeline', 'chart', 'pivot']);
    expect(layoutsOf({ ...base, site_scoped: true, fields: [dateF] })).toEqual(['list', 'wide', 'board', 'gallery', 'feed', 'map', 'calendar', 'timeline', 'chart', 'pivot']);
  });
});
