import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ReportCenter, reportCsv } from './ReportCenter';

/** Report Center: library, run, display modes, as-of stamp, download and print; saved designs; join with a second source. */
const page = () => renderApp(<Routes><Route path="/reports/center" element={<ReportCenter />} /></Routes>, { route: '/reports/center' });

describe('Report Center', () => {
  it('runs a report, shows the as-of stamp and groups with totals, and switches display', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    expect(await screen.findByTestId('rc-asof')).toHaveTextContent(/As of/);
    expect(screen.getByTestId('rc-total')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rc-mode-chart'));
    expect(screen.getByTestId('rc-chart')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rc-mode-table'));
    expect(screen.getByTestId('rc-table')).toBeInTheDocument();
    expect(screen.getByTestId('rc-download')).toHaveAttribute('aria-label', 'Download');
    expect(screen.getByTestId('rc-print')).toBeInTheDocument();
    expect(screen.getByTestId('rc-xlsx')).toHaveAttribute('aria-label', 'Excel');
    expect(screen.getByTestId('rc-docx')).toHaveAttribute('aria-label', 'Word');
    expect(screen.getByTestId('rc-png')).toHaveAttribute('aria-label', 'Picture');
  });


  it('opens the record behind a row (drill-down) from the table', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    fireEvent.click(await screen.findByTestId('rc-mode-table'));
    const link = await screen.findByTestId('rc-drill-0');
    expect(link.getAttribute('href')).toMatch(/^\/registers\/[^/]+\/records\/.+/);
    expect(link).toHaveAttribute('aria-label', 'Open the record behind this row');
  });

  it('saves a design (display and period), lists it and opens it again', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    await screen.findByTestId('rc-asof');
    fireEvent.click(screen.getByTestId('rc-mode-table'));
    fireEvent.change(screen.getByTestId('rc-design-name'), { target: { value: 'My table' } });
    fireEvent.click(screen.getByTestId('rc-design-shared'));
    fireEvent.click(screen.getByTestId('rc-design-save'));
    const list = await screen.findByTestId('rc-design-list');
    await waitFor(() => expect(list).toHaveTextContent('My table'));
    expect(list).toHaveTextContent('Shared');
    fireEvent.click(list.querySelector('button[data-testid^="rc-design-open-"]')!);
    await waitFor(() => expect(screen.getByTestId('rc-mode-table')).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(list.querySelector('button[data-testid^="rc-design-remove-"]')!);
    await waitFor(() => expect(screen.getByTestId('rc-design-list')).not.toHaveTextContent('My table'));
  });

  it('joins the report with a second source, sends the join with the run and shows the joined column', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    await screen.findByTestId('rc-join');
    fireEvent.click(screen.getByTestId('rc-join-add'));
    expect(screen.getByTestId('rc-join-active')).toHaveTextContent('site_code = site_code');
    fireEvent.click(screen.getByTestId('rc-view'));
    await waitFor(() => expect(screen.getByTestId('rc-view')).not.toBeDisabled(), { timeout: 10000 });
    fireEvent.click(await screen.findByTestId('rc-mode-table'));
    await waitFor(() => expect(screen.getByTestId('rc-table')).toHaveTextContent('Joined: State'), { timeout: 10000 });
    fireEvent.click(screen.getByTestId('rc-join-remove'));
    expect(screen.queryByTestId('rc-join-active')).toBeNull();
  });

  it('advanced panel is present and grouped CSV exports groups with totals (11710)', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('rc-advanced')).toBeInTheDocument();
    expect(screen.getByTestId('rc-calc')).toBeInTheDocument();
    expect(screen.getByTestId('rc-layout')).toBeInTheDocument();
    const csv = reportCsv({
      as_of: '2026-12-13T10:00:00.000Z',
      columns: [{ code: 'done', label_en: 'Done', label_ar: 'منجز', kind: 'number' }],
      rows: [], groups: [{ key: 'open', label: 'open', count: 2, sums: { done: 3 } }],
      totals: { count: 2, sums: { done: 3 } },
      layout: { hash: 'abc', view: 'grouped', columns: ['done'], orientation: 'landscape', paper: 'A4', show_totals: true, show_as_of: true, repeat_header: true, calculated: [] },
    } as never, 'en', 'grouped');
    expect(csv).toContain('"group","count","Done"');
    expect(csv).toContain('"open","2","3"');
    expect(csv).toContain('"total","2","3"');
  });


  it('Ask is clearly present in Report Center, opens without blocking the table, and cites numbers (11720)', async () => {
    await signIn('pm'); page();
    const open = await screen.findByTestId('rc-ask-open');
    expect(open).toHaveTextContent(/Ask/);
    expect(screen.getByTestId('rc-ask-contextual')).toBeInTheDocument();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    await screen.findByTestId('rc-asof');
    fireEvent.click(open);
    expect(screen.getByTestId('rc-ask-panel')).toBeInTheDocument();
    expect(screen.getByTestId('rc-view')).not.toBeDisabled();
    fireEvent.change(screen.getByTestId('rc-ask-question'), { target: { value: 'How many by state?' } });
    fireEvent.click(screen.getByTestId('rc-ask-submit'));
    expect(await screen.findByTestId('rc-ask-narrative')).toHaveTextContent('3 [c1]');
    expect(screen.getByTestId('rc-ask-citations')).toHaveTextContent('c1');
    expect(screen.getByTestId('rc-ask-mini-table')).toBeInTheDocument();
    expect(screen.getByTestId('rc-ask-draft')).toHaveTextContent('version 1');
    expect(screen.getByTestId('rc-ask-table')).toHaveTextContent('T-102');
    // Round two edits the SAME draft: one filter changes, and the table,
    // chart and narrative all move to the new definition version together.
    fireEvent.change(screen.getByTestId('rc-ask-filter-column'), { target: { value: 'state' } });
    fireEvent.change(screen.getByTestId('rc-ask-filter-value'), { target: { value: 'approved' } });
    fireEvent.change(screen.getByTestId('rc-ask-question'), { target: { value: 'Only approved?' } });
    fireEvent.click(screen.getByTestId('rc-ask-submit'));
    await waitFor(() => expect(screen.getByTestId('rc-ask-draft')).toHaveTextContent('version 2'));
    expect(screen.getByTestId('rc-ask-narrative')).toHaveTextContent('2 [c1]');
    expect(screen.getByTestId('rc-ask-table')).toHaveTextContent('T-101');
    expect(screen.getByTestId('rc-ask-table')).not.toHaveTextContent('T-102');
    expect(screen.getByTestId('rc-ask-chart')).toHaveTextContent('approved');
    expect(screen.getByTestId('rc-ask-chart')).not.toHaveTextContent('open');
    fireEvent.click(screen.getByTestId('rc-ask-close'));
    expect(screen.queryByTestId('rc-ask-panel')).toBeNull();
  });

  it('a schedule can carry an alert (send only when a figure crosses a limit) and shows it', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.change(screen.getByTestId('rc-sched-name'), { target: { value: 'Alert pack' } });
    fireEvent.change(screen.getByTestId('rc-sched-q'), { target: { value: 'Demo User 01' } });
    fireEvent.click((await screen.findByTestId('rc-sched-found')).querySelector('button')!);
    fireEvent.click(screen.getByTestId('rc-alert-on'));
    fireEvent.change(screen.getByTestId('rc-alert-value'), { target: { value: 'abc' } });
    expect(screen.getByTestId('rc-sched-save')).toBeDisabled();
    fireEvent.change(screen.getByTestId('rc-alert-value'), { target: { value: '10' } });
    fireEvent.click(screen.getByTestId('rc-sched-save'));
    const list = await screen.findByTestId('rc-sched-list');
    expect(list.querySelector('[data-testid^="rc-sched-alert-"]')).toHaveTextContent('Number of rows above 10');
    fireEvent.click(list.querySelector('button[data-testid^="rc-sched-remove-"]')!);
    await waitFor(() => expect(screen.queryByTestId('rc-sched-list')).toBeNull());
  });

  it('adds a calculated column and a colour rule, sends them with the run and paints the cells', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(await screen.findByTestId('rc-view'));
    await screen.findByTestId('rc-layout');
    fireEvent.change(screen.getByTestId('rc-calc-label'), { target: { value: 'Done %' } });
    fireEvent.click(screen.getByTestId('rc-calc-add'));
    expect(screen.getByTestId('rc-calc-list')).toHaveTextContent('Done %');
    fireEvent.click(screen.getByTestId('rc-rule-add'));
    expect(screen.getByTestId('rc-rule-list').querySelectorAll('li')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('rc-view'));
    fireEvent.click(await screen.findByTestId('rc-mode-table'));
    await waitFor(() => expect(screen.getByTestId('rc-table').querySelector('[data-colour="red"]')).not.toBeNull());
    expect(screen.getByTestId('rc-table')).toHaveTextContent('Done %');
    fireEvent.click(screen.getByTestId('rc-rule-remove-0'));
    expect(screen.getByTestId('rc-rule-list').querySelectorAll('li')).toHaveLength(0);
    localStorage.clear();
  });

  it('the CSV starts with the as-of line and quotes cells', () => {
    const csv = reportCsv({ as_of: '2026-11-28T10:00:00.000Z', columns: [{ code: 'a', label_en: 'A', label_ar: 'أ', kind: 'text' }], rows: [{ a: 'x"y' }] } as never, 'en');
    expect(csv).toContain('"as of 2026-11-28T10:00:00.000Z"');
    expect(csv).toContain('"x""y"');
  });
});
