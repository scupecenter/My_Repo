import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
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
    expect(screen.getByTestId('rc-print')).toBeInTheDocument();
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

  it('the CSV starts with the as-of line and quotes cells', () => {
    const csv = reportCsv({ as_of: '2026-11-28T10:00:00.000Z', columns: [{ code: 'a', label_en: 'A', label_ar: 'أ', kind: 'text' }], rows: [{ a: 'x"y' }] } as never, 'en');
    expect(csv).toContain('"as of 2026-11-28T10:00:00.000Z"');
    expect(csv).toContain('"x""y"');
  });
});
