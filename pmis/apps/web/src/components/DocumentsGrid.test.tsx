import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DocumentsGrid } from './DocumentsGrid';
import { renderApp, signIn } from '@/test/utils';
import { API_BASE } from '@/api/client';

describe('documents grid', () => {
  it('is laid out in TableKit tracks: one track per column, the site column pinned, a row per site', async () => {
    await signIn('pm');
    renderApp(<DocumentsGrid />);
    const table = await screen.findByTestId('docs-grid-table');
    expect(table).toHaveAttribute('role', 'table');
    const head = table.querySelector('[role="row"]') as HTMLElement;
    const heads = head.querySelectorAll('[role="columnheader"]');
    expect(heads.length).toBeGreaterThan(1);
    expect(head.style.gridTemplateColumns.split(' ')).toHaveLength(heads.length);
    expect(head.style.gridTemplateColumns).toBe((screen.getByTestId('docs-grid-row-GRD-001').style.gridTemplateColumns));
    expect((heads[0] as HTMLElement).className).toContain('sticky');
    expect(screen.getByTestId('docs-grid-row-GRD-001').querySelector('[role="rowheader"]')).toHaveTextContent('GRD-001');
  });

  it('shows one status per cell from the contract set', async () => {
    await signIn('pm');
    renderApp(<DocumentsGrid />);
    expect(await screen.findByTestId('docs-grid-table')).toBeTruthy();
    expect(screen.getByTestId('docs-grid-cell-GRD-001-A2').getAttribute('data-status')).toBe('approved');
    expect(screen.getByTestId('docs-grid-cell-GRD-001-B1').getAttribute('data-status')).toBe('pending');
  });

  it('narrows the rows to the Site IDs pasted in', async () => {
    await signIn('pm');
    renderApp(<DocumentsGrid />);
    await screen.findByTestId('docs-grid-table');
    fireEvent.change(screen.getByTestId('docs-grid-paste'), { target: { value: 'GRD-002, GRD-003' } });
    expect(await screen.findByTestId('docs-grid-row-GRD-002')).toBeTruthy();
    expect(screen.getByTestId('docs-grid-row-GRD-003')).toBeTruthy();
    expect(screen.queryByTestId('docs-grid-row-GRD-001')).toBeNull();
  });

  it('marks a document not required for one site with a reason', async () => {
    await signIn('pm');
    renderApp(<DocumentsGrid />);
    fireEvent.click(await screen.findByTestId('docs-grid-cell-GRD-001-B1'));
    const mark = screen.getByTestId('docs-grid-mark') as HTMLButtonElement;
    expect(mark.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('docs-grid-reason'), { target: { value: 'Not needed here' } });
    await waitFor(() => expect((screen.getByTestId('docs-grid-mark') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('docs-grid-mark'));
    await waitFor(() => expect(screen.queryByTestId('docs-grid-panel')).toBeNull());
  });

  it('U-14: the old column set becomes the first saved view, once, and it is the default', async () => {
    await signIn('pm');
    renderApp(<DocumentsGrid />);
    await screen.findByTestId('docs-grid-table');
    // the old per-person set (A2, B1) is imported as "My columns" on first use
    await waitFor(async () => {
      const r = await fetch(`${API_BASE}/saved-views?screen_key=documents-grid`).then((x) => x.json()) as { items: { name: string; filters: { cols?: string[] } }[] };
      expect(r.items.map((v) => v.name)).toEqual(['My columns']);
      expect(r.items[0]?.filters.cols).toEqual(['A2', 'B1']);
    });
    const d = await fetch(`${API_BASE}/me/default-views`).then((x) => x.json()) as { items: { screen_key: string }[] };
    expect(d.items.map((x) => x.screen_key)).toContain('documents-grid');
  });

  it('U-14: saving the columns writes the saved view, not the old column door', async () => {
    await signIn('pm');
    renderApp(<DocumentsGrid />);
    await screen.findByTestId('docs-grid-table');
    await waitFor(async () => { const r = await fetch(`${API_BASE}/saved-views?screen_key=documents-grid`).then((x) => x.json()) as { items: unknown[] }; expect(r.items.length).toBe(1); });
    fireEvent.click(screen.getByText('Columns'));
    fireEvent.click(screen.getByTestId('docs-grid-col-A2'));
    fireEvent.click(screen.getByTestId('docs-grid-save-columns'));
    await waitFor(async () => {
      const r = await fetch(`${API_BASE}/saved-views?screen_key=documents-grid`).then((x) => x.json()) as { items: { filters: { cols?: string[] } }[] };
      expect(r.items[0]?.filters.cols).not.toContain('A2');
    });
  });

  it('counts the approved cells of every column in the totals row (display extra totals_row)', async () => {
    await signIn('pm');
    renderApp(<DocumentsGrid />);
    await screen.findByTestId('docs-grid-table');
    const foot = await screen.findByTestId('docs-grid-totals');
    expect(foot).toBeTruthy();
    // the mock grid: 40 sites, every column approved on every tenth site
    expect(screen.getByTestId('wide-totals-value-A2').textContent).toBe('4');
    expect(screen.getByTestId('wide-totals-value-B1').textContent).toBe('4');
    fireEvent.change(screen.getByTestId('wide-totals-fn-A2'), { target: { value: 'count' } });
    expect(screen.getByTestId('wide-totals-value-A2').textContent).toBe('40');
  });
});
