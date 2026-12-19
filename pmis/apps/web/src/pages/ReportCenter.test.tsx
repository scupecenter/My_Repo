import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { ReportCenter, reportCsv } from './ReportCenter';

/** Report Center step 2: library, run, display modes, as-of stamp, download and print. */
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
    expect(screen.getByTestId('rc-pdf')).toHaveAttribute('aria-label', 'PDF');
    expect(screen.getByTestId('rc-xlsx')).toHaveAttribute('aria-label', 'Spreadsheet');
    expect(screen.getByTestId('rc-docx')).toHaveAttribute('aria-label', 'Word');
    expect(screen.getByTestId('rc-png')).toHaveAttribute('aria-label', 'Picture');
    expect(screen.getByTestId('rc-print')).toBeInTheDocument();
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

  it('m076: the region and company pickers go to the run, and the sort orders the rows on screen', async () => {
    await signIn('pm');
    const bodies: Record<string, unknown>[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/reports/') && url.endsWith('/run') && init?.body) bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return orig(input, init);
    }) as typeof fetch;
    try {
      page();
      await screen.findByTestId('rc-report');
      await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
      fireEvent.change(screen.getByTestId('rc-region'), { target: { value: '1' } });
      const company = screen.getByTestId('rc-company') as HTMLSelectElement;
      const cid = [...company.options].find((o) => o.value !== '')!.value;
      fireEvent.change(company, { target: { value: cid } });
      fireEvent.click(screen.getByTestId('rc-view'));
      await screen.findByTestId('rc-asof');
      expect(bodies.at(-1)).toMatchObject({ region_id: 1, company_id: cid });
      // the sort orders the table rows by the picked column
      fireEvent.click(screen.getByTestId('rc-mode-table'));
      const table = await screen.findByTestId('rc-table');
      const cellText = () => within(table).getAllByRole('row').slice(1).map((r) => r.querySelector('td')!.textContent);
      const unsorted = cellText();
      fireEvent.change(screen.getByTestId('rc-sort'), { target: { value: 'site_code' } });
      await waitFor(() => expect(cellText()).toEqual([...unsorted].sort((a, b) => a!.localeCompare(b!))));
      fireEvent.click(screen.getByTestId('rc-sort-dir'));
      await waitFor(() => expect(cellText()).toEqual([...unsorted].sort((a, b) => b!.localeCompare(a!))));
      // the sort also goes to the next run (and so to the PDF, the send and the schedule), which sort on the server
      fireEvent.click(screen.getByTestId('rc-view'));
      await waitFor(() => expect(bodies.at(-1)).toMatchObject({ sort_by: 'site_code', sort_dir: 'desc' }));
    } finally { globalThis.fetch = orig; }
  });

  it('sends to a picked system user, shows it in the delivery log and opens the saved figures', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    fireEvent.click(await screen.findByTestId('rc-send-open'));
    fireEvent.change(await screen.findByTestId('rc-send-q'), { target: { value: 'Demo User 01' } });
    const found = await screen.findByTestId('rc-send-found');
    fireEvent.click(found.querySelector('button')!);
    expect(screen.getByTestId('rc-send-picked').children.length).toBe(1);
    fireEvent.click(screen.getByTestId('rc-send-submit'));
    expect(await screen.findByTestId('rc-sent')).toBeInTheDocument();
    const row = await screen.findByTestId(/^rc-log-0000/);
    fireEvent.click(row.querySelector('button')!);
    expect(await screen.findByTestId('rc-snapshot-note')).toBeInTheDocument();
  });

  it('schedules the report to a picked system user, lists it and removes it', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    expect(await screen.findByTestId('rc-sched-off')).toBeInTheDocument();
    expect(screen.getByTestId('rc-sched-save')).toBeDisabled();
    fireEvent.change(screen.getByTestId('rc-sched-name'), { target: { value: 'Weekly pack' } });
    fireEvent.change(screen.getByTestId('rc-sched-q'), { target: { value: 'Demo User 01' } });
    fireEvent.click((await screen.findByTestId('rc-sched-found')).querySelector('button')!);
    fireEvent.click(screen.getByTestId('rc-sched-save'));
    const list = await screen.findByTestId('rc-sched-list');
    expect(list).toHaveTextContent('Weekly pack');
    fireEvent.click(list.querySelector('button[data-testid^="rc-sched-remove-"]')!);
    await waitFor(() => expect(screen.queryByTestId('rc-sched-list')).toBeNull());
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

  it('saves a design (display, period, calculated column, colour rule), lists it and opens it again', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    await screen.findByTestId('rc-layout');
    fireEvent.click(screen.getByTestId('rc-rule-add'));
    fireEvent.click(screen.getByTestId('rc-mode-table'));
    fireEvent.change(screen.getByTestId('rc-design-name'), { target: { value: 'Red table' } });
    fireEvent.click(screen.getByTestId('rc-design-shared'));
    fireEvent.click(screen.getByTestId('rc-design-save'));
    const list = await screen.findByTestId('rc-design-list');
    await waitFor(() => expect(list).toHaveTextContent('Red table'));
    expect(list).toHaveTextContent('Shared');
    fireEvent.click(screen.getByTestId('rc-rule-remove-0'));
    fireEvent.click(list.querySelector('button[data-testid^="rc-design-open-"]')!);
    await waitFor(() => expect(screen.getByTestId('rc-rule-list').querySelectorAll('li')).toHaveLength(1));
    fireEvent.click(list.querySelector('button[data-testid^="rc-design-remove-"]')!);
    await waitFor(() => expect(screen.getByTestId('rc-design-list')).not.toHaveTextContent('Red table'));
    localStorage.clear();
  });

  it('lists the data sources as a group of the library and runs one', async () => {
    await signIn('pm');
    page();
    const sel = (await screen.findByTestId('rc-report')) as HTMLSelectElement;
    await waitFor(() => expect(sel.querySelector('option[value="src_site_master"]')).not.toBeNull());
    expect(sel.querySelector('optgroup[label="Data sources"]')).not.toBeNull();
    fireEvent.change(sel, { target: { value: 'src_site_master' } });
    fireEvent.click(screen.getByTestId('rc-view'));
    expect(await screen.findByTestId('rc-asof')).toBeInTheDocument();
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
    fireEvent.click(await screen.findByTestId('rc-mode-table'));
    await waitFor(() => expect(screen.getByTestId('rc-table')).toHaveTextContent('Joined: State'));
    fireEvent.click(screen.getByTestId('rc-join-remove'));
    expect(screen.queryByTestId('rc-join-active')).toBeNull();
    localStorage.clear();
  });

  it('places columns on the canvas: remove, reorder and widen, sends the canvas with the run and keeps the full list for the pool', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    await screen.findByTestId('rc-canvas');
    fireEvent.click(await screen.findByTestId('rc-mode-table'));
    await screen.findByTestId('rc-table');
    fireEvent.click(screen.getByTestId('rc-hide-region'));
    fireEvent.click(screen.getByTestId('rc-down-site_code'));
    fireEvent.click(screen.getByTestId('rc-width-state'));
    fireEvent.click(screen.getByTestId('rc-view'));
    await waitFor(() => expect(screen.getByTestId('rc-table')).not.toHaveTextContent('Region'));
    expect(screen.getByTestId('rc-pool-region')).toBeInTheDocument();
    const dt = { setData: () => undefined, getData: () => '' };
    fireEvent.dragStart(screen.getByTestId('rc-pool-region'), { dataTransfer: dt });
    fireEvent.drop(screen.getByTestId('rc-canvas-page'), { dataTransfer: dt });
    fireEvent.click(screen.getByTestId('rc-view'));
    await waitFor(() => expect(screen.getByTestId('rc-table')).toHaveTextContent('Region'));
    fireEvent.click(screen.getByTestId('rc-canvas-reset'));
    expect(screen.queryByTestId('rc-canvas-reset')).toBeNull();
    localStorage.clear();
  });

  it('the CSV starts with the as-of line and quotes cells', () => {
    const csv = reportCsv({ as_of: '2026-11-28T10:00:00.000Z', columns: [{ code: 'a', label_en: 'A', label_ar: 'أ', kind: 'text' }], rows: [{ a: 'x"y' }] } as never, 'en');
    expect(csv).toContain('"as of 2026-11-28T10:00:00.000Z"');
    expect(csv).toContain('"x""y"');
  });

  it('offers no public link while the switch is OFF', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    await screen.findByTestId('rc-asof');
    await screen.findByTestId('rc-send-open');
    expect(screen.queryByTestId('rc-share-open')).toBeNull();
  });

  it('with the switch ON: makes a link, shows the secret once and revokes it', async () => {
    await signIn('pm');
    await api.put('/settings/reports/public-share', { version: 1, body: { enabled: true, days: 3, reason: 'For the client' } });
    page();
    await screen.findByTestId('rc-report');
    await waitFor(() => expect((screen.getByTestId('rc-report') as HTMLSelectElement).value).not.toBe(''));
    fireEvent.click(screen.getByTestId('rc-view'));
    fireEvent.click(await screen.findByTestId('rc-share-open'));
    fireEvent.click(await screen.findByTestId('rc-share-submit'));
    expect(((await screen.findByTestId('rc-share-url')) as HTMLInputElement).value).toMatch(/\/public\/reports\/a{43}$/);
    expect(await screen.findByTestId(/^rc-share-state-/)).toHaveTextContent('Live');
    fireEvent.click(await screen.findByTestId(/^rc-share-revoke-/));
    await waitFor(() => expect(screen.getByTestId(/^rc-share-state-/)).toHaveTextContent('Revoked'));
  });
});
